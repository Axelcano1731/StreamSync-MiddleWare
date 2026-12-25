// Tarea 1.5: no perder regalos ni contar doble.
// - El filtro de spam es solo para comentarios y voz: nunca para regalos,
//   suscripciones, seguidores ni compartidos.
// - Un mensaje que ya llegó (mismo msgId) se descarta.
// - Cada seguidor cuenta una vez por LIVE.
// Criterio: 12 tandas de likes + Galaxy -> sale la alerta y suma 1.000.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive, GALAXY, ROSE, nextMsgId } from './helpers/fakeTikTok.js';

let io;
let controller;
let tiktokService;
let stats;
let config;
let live;

before(async () => {
  useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  stats = await import('../services/statsTracker.js');
  config = await import('../config/alertConfig.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
  config.updateConfig('goals', {
    diamonds: { enabled: true, target: 5000 },
    followers: { enabled: true, target: 10 },
  });
});

let room = 1;
beforeEach(async () => {
  controller.disconnectFromTikTok();
  // Cada prueba en su propio LIVE (otro roomId): todo empieza de cero.
  live = createFakeLive({ roomId: String(7450000000000009000n + BigInt(room++)) });
  tiktokService.setConnectionFactory(live.factory);
  controller.connectToTikTok('axelgp', io);
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(io.sent('status').at(-1)?.status, 'online');
  io.clear();
});

after(() => controller.disconnectFromTikTok());

const goals = () => config.getConfig().goals;
const totals = () => stats.getSessionSummary().totals;
const alerts = (type) => io.sent('alert').filter((a) => a.type === type);

test('12 tandas de likes + Galaxy: sale la alerta y suma 1.000', async () => {
  for (let i = 0; i < 12; i++) live.like('fan1', 15);
  live.gift('fan1', GALAXY);
  await sleep(10);

  assert.equal(alerts('gift').length, 1, 'alerta del regalo');
  assert.equal(goals().diamonds.current, 1000, 'meta de monedas');
  assert.equal(totals().diamonds, 1000, 'estadísticas');
  assert.equal(io.sent('gift').length, 1, 'página de alertas (evento gift)');
});

test('seguir y compartir tampoco se pierden por muchos likes', async () => {
  for (let i = 0; i < 12; i++) live.like('fan2', 15);
  live.follow('fan2');
  live.share('fan2');
  await sleep(10);
  assert.equal(alerts('follow').length, 1);
  assert.equal(alerts('share').length, 1);
  assert.equal(goals().followers.current, 1);
});

test('el filtro de spam sigue funcionando para comentarios', async () => {
  for (let i = 0; i < 15; i++) live.chat('spammer', `mensaje ${i}`);
  await sleep(10);
  const chatAlerts = alerts('chat').length;
  assert.ok(chatAlerts <= 10, `se filtraron comentarios repetidos (${chatAlerts} alertas de chat)`);
  assert.ok(chatAlerts >= 1);
  // Y un regalo de esa misma persona igual cuenta.
  live.gift('spammer', ROSE, { repeatCount: 5 });
  await sleep(10);
  assert.equal(alerts('gift').length, 1);
  assert.equal(goals().diamonds.current, 5);
});

test('el mismo regalo (mismo msgId) que llega dos veces cuenta una vez', async () => {
  const msgId = nextMsgId();
  live.gift('fan3', GALAXY, { msgId });
  live.gift('fan3', GALAXY, { msgId });
  await sleep(10);
  assert.equal(totals().diamonds, 1000);
  assert.equal(goals().diamonds.current, 1000);
  assert.equal(io.sent('gift').length, 1);
  assert.equal(alerts('gift').length, 1);
});

test('un combo con el mismo msgId en cada paso no pierde el total', async () => {
  // Por si TikTok repite el msgId en los pasos del combo: el final (con
  // repeatEnd) debe contarse igual.
  const msgId = nextMsgId();
  for (let n = 1; n <= 5; n++) {
    live.gift('fan4', ROSE, { msgId, combo: true, groupId: '777', repeatCount: n, repeatEnd: n === 5 ? 1 : 0 });
  }
  await sleep(10);
  assert.equal(totals().diamonds, 5);
  assert.equal(io.sent('gift').length, 1);
});

test('comentarios y likes repetidos (mismo msgId) se descartan', async () => {
  const chatId = nextMsgId();
  live.chat('fan5', 'hola', { common: { msgId: chatId } });
  live.chat('fan5', 'hola', { common: { msgId: chatId } });
  const likeId = nextMsgId();
  live.like('fan5', 10, { common: { msgId: likeId } });
  live.like('fan5', 10, { common: { msgId: likeId } });
  await sleep(10);
  assert.equal(io.sent('chat').length, 1);
  assert.equal(totals().likes, 10);
});

test('cada seguidor cuenta una vez por LIVE', async () => {
  live.follow('fan6');
  live.follow('fan6'); // deja de seguir y vuelve a seguir
  live.follow('fan7');
  await sleep(10);
  assert.equal(goals().followers.current, 2, 'meta de seguidores');
  assert.equal(totals().followers, 2, 'estadísticas');
  // La página de alertas sigue recibiendo el evento, con un campo nuevo.
  const sent = io.sent('follow');
  assert.equal(sent.length, 3);
  assert.deepEqual(sent.map((f) => f.firstFollow), [true, false, true]);
});

test('tras una caída, los mensajes que TikTok vuelve a mandar no cuentan doble', async () => {
  const replay = [nextMsgId(), nextMsgId()];
  live.gift('fan8', GALAXY, { msgId: replay[0] });
  live.follow('fan8', { common: { msgId: replay[1] } });
  await sleep(10);
  live.drop();
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  // Al reconectar, TikTok manda otra vez los últimos mensajes.
  live.gift('fan8', GALAXY, { msgId: replay[0] });
  live.follow('fan8', { common: { msgId: replay[1] } });
  await sleep(10);
  assert.equal(totals().diamonds, 1000);
  assert.equal(goals().diamonds.current, 1000);
  assert.equal(goals().followers.current, 1);
});

test('en un LIVE nuevo, quien ya siguió en el anterior vuelve a contar', async () => {
  live.follow('fan9');
  await sleep(10);
  assert.equal(goals().followers.current, 1);
  // Otro LIVE
  controller.disconnectFromTikTok();
  live = createFakeLive({ roomId: '7450000000000009999' });
  tiktokService.setConnectionFactory(live.factory);
  controller.connectToTikTok('axelgp', io);
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  live.follow('fan9');
  await sleep(10);
  assert.equal(goals().followers.current, 1);
  assert.equal(io.sent('follow').at(-1).firstFollow, true);
});
