// Tarea 1.3: conectarse sola.
// - Al abrir la app se conecta con el usuario guardado ("Conectar sola").
// - Si no estás en vivo dice "Esperando a que salgas en vivo" y revisa cada 30 s.
// - Si se cae, reintenta sin límite (pausas de hasta 60 s) mientras el LIVE siga.
// - Cuando el LIVE termina, vuelve a esperar al siguiente.
// - Los errores se dicen en español.
//
// Las pausas se acortan (30 s -> 40 ms) para que la prueba dure segundos.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { useTempDataDir, createFakeIo, flush, sleep } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';

const WAIT = 40; // "30 s"
const BASE = 5; // "2 s"
const MAX = 30; // "60 s"

let dir;
let io;
let controller;
let tiktokService;
let alertConfig;

before(async () => {
  dir = useTempDataDir({
    'alertConfig.json': { tiktok: { username: '@axelgp', autoConnect: true } },
  });
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  alertConfig = await import('../config/alertConfig.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: WAIT, baseDelayMs: BASE, maxDelayMs: MAX });
});

beforeEach(() => {
  controller.disconnectFromTikTok();
  io.clear();
});

after(() => {
  controller.disconnectFromTikTok();
});

const statuses = () => io.sent('status');
const lastStatus = () => statuses().at(-1);

async function waitFor(check, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(5);
  }
  return false;
}

function useLive(options) {
  const live = createFakeLive(options);
  tiktokService.setConnectionFactory(live.factory);
  return live;
}

test('al abrir la app se conecta sola con el usuario guardado', async () => {
  const live = useLive({ isLive: true });
  const started = controller.startAutoConnect(io);
  assert.equal(started, true);
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'), 'debía quedar conectada');
  assert.equal(live.connections[0].uniqueId, 'axelgp', 'usa el usuario guardado, sin la @');
  assert.equal(lastStatus().roomId, live.roomId);
});

test('con "Conectar sola" apagado no se conecta al abrir', async () => {
  const live = useLive({ isLive: true });
  alertConfig.updateConfig('tiktok', { autoConnect: false });
  try {
    assert.equal(controller.startAutoConnect(io), false);
    await sleep(WAIT);
    assert.equal(live.connections.length, 0);
    assert.equal(lastStatus().status, 'offline');
  } finally {
    alertConfig.updateConfig('tiktok', { autoConnect: true });
  }
});

test('si aún no estás en vivo espera, revisa cada 30 s y se conecta al empezar', async () => {
  const live = useLive({ isLive: false });
  controller.startAutoConnect(io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'waiting'));
  assert.equal(lastStatus().message, 'Esperando a que salgas en vivo');
  assert.equal(lastStatus().nextCheckMs, WAIT);

  // Varias revisiones sin estar en vivo: sigue esperando, sin rendirse.
  await sleep(WAIT * 3.5);
  assert.ok(live.fetchIsLiveCalls >= 3, `revisó ${live.fetchIsLiveCalls} veces`);
  assert.equal(statuses().filter((s) => s.status === 'error').length, 0, 'no es un error');
  assert.equal(statuses().filter((s) => s.status === 'online').length, 0);

  // Sale en vivo: en la siguiente revisión se conecta.
  const t0 = Date.now();
  live.isLive = true;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'), 'debía conectarse');
  assert.ok(Date.now() - t0 <= WAIT * 2, 'se conecta en la siguiente revisión');
});

test('si se cae, reintenta sin límite (más de 5 veces) y vuelve', async () => {
  const live = useLive({ isLive: true });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));

  // TikTok deja de responder durante 8 intentos.
  live.connectError = new Error('Websocket connection failed, Error: 503');
  live.drop();
  assert.equal(lastStatus().status, 'reconnecting');
  assert.ok(await waitFor(() => live.connections.length >= 1 + 8, 5000), 'sigue intentando');
  const errors = statuses().filter((s) => s.status === 'error');
  assert.ok(errors.length >= 7);
  assert.equal(errors.at(-1).message, 'TikTok no responde. StreamSync vuelve a intentarlo sola.');
  // Pausas cada vez más largas, con tope.
  const delays = errors.map((e) => e.nextRetryMs);
  assert.ok(delays.every((d) => d <= MAX), `tope de pausa: ${delays}`);
  assert.equal(Math.max(...delays), MAX);

  // TikTok vuelve: se conecta y el contador de pausas vuelve a empezar.
  live.connectError = null;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online', 3000), 'debía volver');
});

test('cuando el LIVE termina dice "terminó", espera el siguiente y se conecta', async () => {
  const live = useLive({ isLive: true });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));

  live.end();
  const after = statuses().slice(-2).map((s) => s.status);
  assert.deepEqual(after, ['ended', 'waiting'], 'terminó y espera (no "reconectando")');
  await sleep(WAIT * 2.5);
  assert.equal(lastStatus().status, 'waiting');

  live.isLive = true;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
});

test('si se cae y el LIVE ya terminó, pasa a esperar (no insiste)', async () => {
  const live = useLive({ isLive: true });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
  live.isLive = false;
  live.drop();
  assert.ok(await waitFor(() => lastStatus()?.status === 'waiting'));
});

test('al desconectar a propósito deja de esperar y de reintentar', async () => {
  const live = useLive({ isLive: false });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'waiting'));
  controller.disconnectFromTikTok();
  const calls = live.fetchIsLiveCalls;
  await sleep(WAIT * 3);
  assert.equal(live.fetchIsLiveCalls, calls, 'no vuelve a revisar');
  assert.equal(lastStatus().status, 'offline');
});

test('una sola conexión activa: pedir conectar dos veces no duplica eventos', async () => {
  const live = useLive({ isLive: true });
  controller.connectToTikTok('axelgp', io);
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
  await sleep(20);
  io.clear();
  live.chat('fan1', 'hola');
  assert.equal(io.sent('chat').length, 1);
});

test('errores en español: usuario no encontrado, sin internet, TikTok no responde', async () => {
  // Así llega el error real de la librería con un usuario que no existe.
  const notFound = new Error('Failed to retrieve room info from all sources.');
  notFound.errors = [
    new Error('Failed to extract the SIGI_STATE HTML tag, you might be blocked by TikTok.'),
    new Error('InvalidResponseError: API Error 19881007 (user_not_found)'),
    new Error('Failed to extract status from Euler.'),
  ];
  const noInternet = Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error('getaddrinfo ENOTFOUND www.tiktok.com'), { code: 'ENOTFOUND' }),
  });

  assert.equal(controller.classifyError(notFound, 'axelgp').kind, 'notFound');
  assert.match(controller.classifyError(notFound, 'axelgp').message, /^Usuario no encontrado/);
  assert.equal(controller.classifyError(noInternet).kind, 'network');
  assert.match(controller.classifyError(noInternet).message, /^Sin internet/);
  assert.equal(controller.classifyError(new Error('Unexpected server response: 500')).kind, 'tiktok');

  // Y se ve en pantalla (estado "error" con el mensaje), sin rendirse.
  const live = useLive({ isLive: true });
  live.fetchError = notFound;
  controller.connectToTikTok('noexiste', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'error'));
  assert.match(lastStatus().message, /^Usuario no encontrado: revisa que @noexiste/);
  live.fetchError = noInternet;
  assert.ok(await waitFor(() => /^Sin internet/.test(lastStatus()?.message || '')));
  live.fetchError = null;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
});

test('el usuario y "Conectar sola" quedan guardados en los ajustes', () => {
  controller.updateTikTokSettings({ username: '@otro_usuario ', autoConnect: false });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'alertConfig.json'), 'utf8'));
  assert.deepEqual(saved.tiktok, { username: 'otro_usuario', autoConnect: false });
  assert.deepEqual(controller.getTikTokSettings(), { username: 'otro_usuario', autoConnect: false });
  controller.updateTikTokSettings({ username: 'axelgp', autoConnect: true });
});

// Tarea 1.10: la app no ofrece reiniciar para actualizarse en pleno LIVE.
// Para eso pregunta si hay un LIVE en curso, contando también las caídas.
test('sabe si hay un LIVE en curso (también durante una caída), para no reiniciar en vivo', async () => {
  const live = useLive({ isLive: false });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'waiting'));
  assert.equal(controller.isLiveInProgress(), false, 'esperando el LIVE: no está en vivo');

  live.isLive = true;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
  assert.equal(controller.isLiveInProgress(), true, 'conectada: en vivo');

  // Se cae el internet a mitad del LIVE: sigue contando como en vivo.
  live.connectError = new Error('Websocket connection failed, Error: 503');
  live.drop();
  assert.equal(controller.isLiveInProgress(), true, 'reconectando: en vivo');
  assert.ok(await waitFor(() => lastStatus()?.status === 'error'));
  assert.equal(controller.isLiveInProgress(), true, 'reintentando tras una caída: en vivo');
  live.connectError = null;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));

  // Termina el LIVE: ya no está en vivo.
  live.end();
  assert.equal(controller.isLiveInProgress(), false, 'terminó: no está en vivo');

  // Desconectar a propósito: tampoco.
  live.isLive = true;
  assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
  controller.disconnectFromTikTok();
  assert.equal(controller.isLiveInProgress(), false, 'desconectada: no está en vivo');
});

test('un error antes de empezar (usuario mal escrito) no cuenta como LIVE en curso', async () => {
  const live = useLive({ isLive: true });
  live.fetchError = new Error('InvalidResponseError: API Error 19881007 (user_not_found)');
  controller.connectToTikTok('noexiste', io);
  assert.ok(await waitFor(() => lastStatus()?.status === 'error'));
  assert.equal(controller.isLiveInProgress(), false);
});

// Prueba final de la fase 1: con un corte largo (75 s) las pausas crecían
// hasta 60 s y, al volver internet, StreamSync tardaba hasta ~47 s más en
// reconectar: los regalos de ese rato se perdían. A mitad de un LIVE las
// pausas ahora llegan como mucho a 10 s; si aún no estás en vivo, siguen
// creciendo hasta 60 s (no hace falta insistir tanto).
test('a mitad de un LIVE, tras un corte largo, reintenta seguido (pausa máxima corta)', async () => {
  const LIVE_MAX = 12; // "10 s"
  controller._setTimingForTests({ waitMs: WAIT, baseDelayMs: BASE, maxDelayMs: MAX, liveMaxDelayMs: LIVE_MAX });
  try {
    const live = useLive({ isLive: true });
    controller.connectToTikTok('axelgp', io);
    assert.ok(await waitFor(() => lastStatus()?.status === 'online'));

    live.connectError = new Error('Websocket connection failed, Error: 503');
    live.drop();
    assert.ok(await waitFor(() => statuses().filter((s) => s.status === 'error').length >= 6, 5000));
    const delays = statuses().filter((s) => s.status === 'error').map((s) => s.nextRetryMs);
    assert.equal(Math.max(...delays), LIVE_MAX, `pausas en vivo: ${delays}`);

    live.connectError = null;
    assert.ok(await waitFor(() => lastStatus()?.status === 'online'));
    controller.disconnectFromTikTok();
    io.clear();

    // Antes de empezar el LIVE (TikTok no responde): pausas de hasta 60 s.
    live.fetchError = new Error('TikTok error 500');
    controller.connectToTikTok('axelgp', io);
    assert.ok(await waitFor(() => statuses().filter((s) => s.status === 'error').length >= 6, 5000));
    const before = statuses().filter((s) => s.status === 'error').map((s) => s.nextRetryMs);
    assert.equal(Math.max(...before), MAX, `pausas sin LIVE: ${before}`);
    live.fetchError = null;
  } finally {
    controller._setTimingForTests({ waitMs: WAIT, baseDelayMs: BASE, maxDelayMs: MAX });
  }
});
