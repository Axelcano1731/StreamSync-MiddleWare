// Tarea 2.2: simulador.
// - Botones para simular seguidor, regalo, combo, suscripción, sticker,
//   lluvia de likes y un directo completo.
// - Los eventos simulados pasan por el mismo camino que los de TikTok (página
//   de alertas, voz, sonidos...), llevan prueba: true y NO cuentan: ni en las
//   estadísticas, ni en las metas, ni en el registro del LIVE, ni en la
//   biblioteca de stickers.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDataDir, flush, sleep } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-panel-prueba-0123456789';
const SOUND = 'data:audio/mpeg;base64,' + Buffer.from('sonido-de-prueba').toString('base64');

let dir;
let base;
let io;
let live;
let server;
let panel;
let sim;
let stats;
let config;
let library;
let recorder;

const totals = () => stats.getSessionSummary().totals;
const csv = () => {
  recorder.flushLiveRecord();
  const lives = recorder.getLivesDir();
  if (!fs.existsSync(lives)) return '';
  return fs
    .readdirSync(lives)
    .map((f) => path.join(lives, f, 'eventos.csv'))
    .filter((f) => fs.existsSync(f))
    .map((f) => fs.readFileSync(f, 'utf8'))
    .join('\n');
};
// Espera a que el panel reciba al menos n eventos con ese nombre.
async function waitFor(event, n = 1, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (panel.got(event).length >= n) return panel.got(event);
    await sleep(10);
  }
  return panel.got(event);
}

before(async () => {
  dir = useTempDataDir({
    'alertConfig.json': {
      goals: {
        likes: { target: 1000, current: 0, enabled: true },
        followers: { target: 100, current: 0, enabled: true },
        gifts: { target: 100, current: 0, enabled: true },
        diamonds: { target: 5000, current: 0, enabled: true },
      },
    },
  });
  server = await import('../Server.js');
  sim = await import('../services/simulator.js');
  stats = await import('../services/statsTracker.js');
  config = await import('../config/alertConfig.js');
  library = await import('../services/stickerLibrary.js');
  recorder = await import('../services/liveRecorder.js');
  const stickers = await import('../services/stickerSoundService.js');
  const tiktokService = await import('../services/tiktokService.js');
  const controller = await import('../controllers/tiktokController.js');

  library._setDownloaderForTests(async () => {
    throw new Error('sin internet en pruebas');
  });
  stickers.setStickerSound('7651995756632574741', { fileName: 'pedo.mp3', soundData: SOUND, volume: 0.5, type: 'emote' });

  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;
  io = started.io;

  live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  await flush();
  // El simulador va rápido en las pruebas (un «directo completo» dura ms).
  sim._setSpeedForTests(200);
  panel = await connectSocket(base, { auth: { key: KEY } });
});

beforeEach(() => {
  panel.received.length = 0;
});

after(async () => {
  sim.stopSimulation();
  panel?.close();
  await server.stopBackendServer();
});

test('seguidor simulado: llega a la página de alertas con prueba: true y no cuenta', async () => {
  const before = totals();
  const res = await panel.emitWithAck('simulate', { kind: 'follow' });
  assert.equal(res.ok, true, JSON.stringify(res));
  const [follow] = await waitFor('follow');
  assert.ok(follow, 'la página de alertas recibe «follow»');
  assert.equal(follow.prueba, true);
  assert.ok(follow.uniqueId, 'lleva un nombre');
  assert.deepEqual(totals(), before, 'las estadísticas no cambian');
  assert.equal(config.getConfig().goals.followers.current, 0, 'la meta no sube');
});

test('regalo simulado: mismos campos que uno real, con prueba: true, y no suma monedas', async () => {
  const before = totals();
  await panel.emitWithAck('simulate', { kind: 'gift' });
  const [gift] = await waitFor('gift');
  for (const field of ['uniqueId', 'giftId', 'giftName', 'repeatCount', 'diamondCount', 'repeatEnd']) {
    assert.ok(field in gift, `falta ${field}`);
  }
  assert.equal(gift.prueba, true);
  assert.deepEqual(totals(), before);
  assert.equal(config.getConfig().goals.diamonds.current, 0);
  assert.equal(config.getConfig().goals.gifts.current, 0);
});

test('regalo simulado de uno elegido (por ejemplo, Galaxy)', async () => {
  await panel.emitWithAck('simulate', { kind: 'gift', giftId: 11046, giftName: 'Galaxy', diamonds: 1000 });
  const [gift] = await waitFor('gift');
  assert.equal(gift.giftName, 'Galaxy');
  assert.equal(gift.diamondCount, 1000);
  assert.equal(String(gift.giftId), '11046');
});

test('combo simulado: una sola alerta al final, con el total («x5»)', async () => {
  await panel.emitWithAck('simulate', { kind: 'combo', count: 5 });
  await sim._whenIdleForTests();
  await sleep(30);
  const gifts = panel.got('gift');
  assert.equal(gifts.length, 1, 'el combo suena una vez');
  assert.equal(gifts[0].repeatCount, 5);
  assert.equal(gifts[0].isStreak, true);
  assert.equal(gifts[0].prueba, true);
});

test('suscripción simulada: la página de alertas recibe «subscribe»', async () => {
  await panel.emitWithAck('simulate', { kind: 'subscribe' });
  const [sub] = await waitFor('subscribe');
  assert.ok(sub, 'llega «subscribe»');
  assert.equal(sub.prueba, true);
  assert.equal(totals().followers, 0);
});

test('sticker simulado: suena el sticker con sonido y no entra a la biblioteca', async () => {
  const before = library.getStickerLibrary().length;
  await panel.emitWithAck('simulate', { kind: 'sticker' });
  const [sound] = await waitFor('stickerSound');
  assert.ok(sound, 'se pide el sonido del sticker');
  assert.equal(sound.giftName, '7651995756632574741');
  assert.equal(sound.prueba, true);
  assert.equal(library.getStickerLibrary().length, before, 'la biblioteca no cambia');
});

test('lluvia de likes simulada: muchos likes, ninguno cuenta', async () => {
  await panel.emitWithAck('simulate', { kind: 'likes' });
  await sim._whenIdleForTests();
  const likes = panel.got('like');
  assert.ok(likes.length >= 20, `llegaron ${likes.length} likes`);
  assert.ok(likes.every((l) => l.prueba === true));
  assert.equal(totals().likes, 0);
  assert.equal(config.getConfig().goals.likes.current, 0);
});

test('directo completo simulado: de todo un poco, y nada queda registrado', async () => {
  const res = await panel.emitWithAck('simulate', { kind: 'full' });
  assert.equal(res.ok, true);
  await sim._whenIdleForTests();
  for (const event of ['chat', 'like', 'follow', 'gift', 'subscribe', 'share', 'emote']) {
    assert.ok(panel.got(event).length > 0, `faltó «${event}»`);
    assert.ok(panel.got(event).every((e) => e.prueba === true), `«${event}» sin prueba: true`);
  }
  // Las alertas y la voz que salen de esos eventos también van marcadas.
  for (const event of ['alert', 'tts']) {
    assert.ok(panel.got(event).length > 0, `faltó «${event}»`);
    assert.ok(panel.got(event).every((e) => e.prueba === true), `«${event}» sin prueba: true`);
  }
  const t = totals();
  for (const key of ['likes', 'comments', 'followers', 'shares', 'gifts', 'diamonds']) assert.equal(t[key], 0, key);
  assert.ok(!/prueba_/.test(csv()), 'el registro del LIVE no tiene eventos de prueba');
  assert.equal(sim.getSimulationStatus().running, false);
});

test('el directo completo se puede detener a la mitad', async () => {
  sim._setSpeedForTests(20);
  try {
    await panel.emitWithAck('simulate', { kind: 'full' });
    assert.equal(sim.getSimulationStatus().running, true);
    await sleep(40);
    await panel.emitWithAck('stopSimulation');
    assert.equal(sim.getSimulationStatus().running, false);
    const seen = panel.received.length;
    await sleep(300);
    const after = panel.received.filter((r) => ['chat', 'like', 'gift', 'follow'].includes(r.event)).length;
    const beforeStop = panel.received.slice(0, seen).filter((r) => ['chat', 'like', 'gift', 'follow'].includes(r.event)).length;
    assert.equal(after, beforeStop, 'después de detener no llega nada más');
  } finally {
    sim._setSpeedForTests(200);
  }
});

test('un evento real después de simular sigue contando normal', async () => {
  live.follow('seguidora_real');
  live.gift('seguidora_real');
  await flush();
  const follow = panel.got('follow').find((f) => f.uniqueId === 'seguidora_real');
  assert.ok(follow);
  assert.equal(follow.prueba, undefined, 'lo real no lleva prueba');
  assert.equal(totals().followers, 1);
  assert.equal(totals().diamonds, 1);
  assert.match(csv(), /seguidora_real/);
});

test('sin la clave del panel no se puede simular', async () => {
  const listener = await connectSocket(base);
  try {
    const res = await listener.emitWithAck('simulate', { kind: 'follow' });
    assert.equal(res.ok, false);
    await sleep(50);
    assert.equal(panel.got('follow').length, 0);
  } finally {
    listener.close();
  }
});

test('un tipo que no existe responde con un mensaje claro', async () => {
  const res = await panel.emitWithAck('simulate', { kind: 'ruleta' });
  assert.equal(res.ok, false);
  assert.match(res.error, /no se puede simular/i);
});
