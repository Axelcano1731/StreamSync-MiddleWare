// Suscripciones de TikTok.
// tiktok-live-connector 2.6 no tiene WebcastEvent.SUBSCRIBE, así que la alerta
// de suscriptor nunca salía en un LIVE real. Las suscripciones llegan como
// SUB_NOTIFY ("subNotify") y SUPER_FAN_JOIN ("superFanJoin"); las dos salen
// hacia la página de alertas como "subscribe" (uniqueId, profilePic), una sola
// vez por persona en cada LIVE.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { WebcastEvent } from 'tiktok-live-connector';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';

let dataDir;
let io;
let controller;
let tiktokService;
let liveSession;
let live;

before(async () => {
  dataDir = useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  liveSession = await import('../services/liveSession.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
});

after(() => controller.disconnectFromTikTok());

let room = 1;
const otroLive = () => String(7450000000000031000n + BigInt(room++));

async function esperarConectado() {
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(io.sent('status').at(-1)?.status, 'online');
}

// Conecta a un LIVE (nuevo, salvo que se pase el mismo roomId).
async function conectar(roomId = otroLive()) {
  controller.disconnectFromTikTok();
  live = createFakeLive({ roomId });
  tiktokService.setConnectionFactory(live.factory);
  controller.connectToTikTok('axelgp', io);
  await esperarConectado();
  io.clear();
}

const suscritos = () => io.sent('subscribe').map((s) => s.uniqueId);

test('la librería no tiene SUBSCRIBE: las suscripciones llegan como subNotify y superFanJoin', () => {
  assert.equal(WebcastEvent.SUBSCRIBE, undefined);
  assert.equal(WebcastEvent.SUB_NOTIFY, 'subNotify');
  assert.equal(WebcastEvent.SUPER_FAN_JOIN, 'superFanJoin');
});

test('subNotify: sale «subscribe» con el usuario y su foto', async () => {
  await conectar();
  live.subNotify('ana');
  await sleep(20);
  const [sub, ...otros] = io.sent('subscribe');
  assert.ok(sub, 'llega «subscribe»');
  assert.equal(otros.length, 0);
  assert.equal(sub.uniqueId, 'ana');
  assert.equal(sub.profilePic, 'https://example.invalid/ana.jpg');
});

test('superFanJoin sin data.user: el usuario se busca dentro del mensaje', async () => {
  await conectar();
  const data = live.superFanJoin('beto');
  assert.equal(data.user, undefined, 'como puede llegar de TikTok: sin data.user');
  await sleep(20);
  assert.deepEqual(suscritos(), ['beto']);
  assert.equal(io.sent('subscribe')[0].profilePic, 'https://example.invalid/beto.jpg');
});

test('superFanJoin que también nombra al streamer: la alerta es para el fan', async () => {
  await conectar();
  live.superFanJoin('carla', { conStreamer: 'axelgp' });
  await sleep(20);
  assert.deepEqual(suscritos(), ['carla']);
});

test('una sola vez por persona en cada LIVE, aunque lleguen los dos avisos o se repitan', async () => {
  await conectar();
  live.subNotify('dani');
  live.superFanJoin('dani');
  live.subNotify('dani');
  live.superFanJoin('dani', { enDataUser: true });
  live.subNotify('eva');
  await sleep(30);
  assert.deepEqual(suscritos(), ['dani', 'eva']);
});

test('si se cae la conexión a mitad del LIVE, al volver no se repite', async () => {
  await conectar();
  live.subNotify('fer');
  await sleep(10);
  live.drop();
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(io.sent('status').at(-1)?.status, 'online');
  live.subNotify('fer');
  live.superFanJoin('fer');
  await sleep(20);
  assert.deepEqual(suscritos(), ['fer']);
});

test('en otro LIVE, la misma persona vuelve a tener su alerta', async () => {
  await conectar();
  live.subNotify('gabi');
  await sleep(10);
  assert.deepEqual(suscritos(), ['gabi']);
  await conectar();
  live.superFanJoin('gabi');
  await sleep(10);
  assert.deepEqual(suscritos(), ['gabi']);
});

test('la lista de suscritos del LIVE se guarda con su progreso (por si se cierra la app)', async () => {
  await conectar();
  live.subNotify('hugo');
  await sleep(10);
  liveSession.saveLiveSession();
  const guardado = JSON.parse(fs.readFileSync(path.join(dataDir, 'sesion-actual.json'), 'utf8'));
  assert.deepEqual(guardado.parts.eventGuard.subscribers, ['hugo']);
});

test('sin usuario en ningún lado: no sale una alerta a nombre de nadie', async () => {
  await conectar();
  live.superFanJoin(null);
  await sleep(20);
  assert.equal(io.sent('subscribe').length, 0);
});

test('el botón de prueba del panel puede repetir la misma persona (no cuenta para el LIVE)', async () => {
  await conectar();
  const datos = { user: { displayId: 'prueba_ivan', avatarThumb: { urlList: [] } }, common: { msgId: 'sim-1' } };
  controller.simulateTikTokEvent(WebcastEvent.SUB_NOTIFY, datos, io);
  controller.simulateTikTokEvent(WebcastEvent.SUB_NOTIFY, { ...datos, common: { msgId: 'sim-2' } }, io);
  await sleep(10);
  const subs = io.sent('subscribe');
  assert.equal(subs.length, 2);
  assert.ok(subs.every((s) => s.prueba === true && s.uniqueId === 'prueba_ivan'));
});
