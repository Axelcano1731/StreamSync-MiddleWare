// Tarea 1.4: seguir después de una caída.
// - El LIVE se reconoce por su roomId: si es el mismo, se sigue sumando; si es
//   otro, se empieza de cero.
// - El progreso se guarda cada 30 s para sobrevivir a cerrar la app.
// Criterio: 2.010 monedas antes de la caída siguen siendo 2.010 después.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive, GALAXY, ROSE } from './helpers/fakeTikTok.js';

let dir;
let io;
let controller;
let tiktokService;
let stats;
let config;
let liveSession;

before(async () => {
  dir = useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  stats = await import('../services/statsTracker.js');
  config = await import('../config/alertConfig.js');
  liveSession = await import('../services/liveSession.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
  config.updateConfig('goals', { diamonds: { enabled: true, target: 5000 } });
});

beforeEach(() => {
  controller.disconnectFromTikTok();
  io.clear();
});

after(() => {
  controller.disconnectFromTikTok();
});

const lastStatus = () => io.sent('status').at(-1);
async function waitOnline(ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (lastStatus()?.status === 'online') return true;
    await sleep(5);
  }
  return false;
}

function useLive(options) {
  const live = createFakeLive(options);
  tiktokService.setConnectionFactory(live.factory);
  return live;
}

const coins = () => stats.getSessionSummary().totals.diamonds;
const goal = () => config.getConfig().goals.diamonds.current;

function send2010(live) {
  live.gift('fan1', GALAXY);
  live.gift('fan2', GALAXY);
  live.gift('fan3', ROSE, { repeatCount: 10 });
}

test('2.010 monedas antes de la caída siguen siendo 2.010 después (mismo LIVE)', async () => {
  const live = useLive({ roomId: '7450000000000000101' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  send2010(live);
  await sleep(10);
  assert.equal(coins(), 2010);
  assert.equal(goal(), 2010);

  live.drop();
  assert.ok(await waitOnline(), 'debía reconectar');
  assert.equal(lastStatus().resumed, true, 'avisa que sigue en el mismo LIVE');
  assert.equal(coins(), 2010, 'estadísticas');
  assert.equal(goal(), 2010, 'meta del overlay');
  assert.equal(stats.getTopDonors(1)[0].uniqueId, 'fan1');

  // Y sigue sumando encima.
  live.gift('fan4', ROSE);
  await sleep(10);
  assert.equal(coins(), 2011);
  assert.equal(goal(), 2011);
});

test('desconectar a mano y volver al mismo LIVE tampoco borra nada', async () => {
  const live = useLive({ roomId: '7450000000000000111' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  send2010(live);
  await sleep(10);
  controller.disconnectFromTikTok();
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  assert.equal(coins(), 2010);
  assert.equal(goal(), 2010);
});

test('otro LIVE (otro roomId) empieza de cero', async () => {
  useLive({ roomId: '7450000000000000202' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  assert.equal(coins(), 0);
  assert.equal(goal(), 0);
  assert.notEqual(lastStatus().resumed, true);
});

test('el fin del LIVE no borra los números (se ven hasta el siguiente LIVE)', async () => {
  const live = useLive({ roomId: '7450000000000000303' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  live.gift('fan1', GALAXY);
  await sleep(10);
  live.end();
  assert.equal(coins(), 1000);
  assert.equal(goal(), 1000);
});

test('cambiar la meta desde el panel no pisa el progreso actual', async () => {
  const live = useLive({ roomId: '7450000000000000404' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  live.gift('fan1', GALAXY);
  await sleep(10);
  assert.equal(goal(), 1000);
  // El panel manda todas las metas con el "progreso" que tenía en pantalla (0).
  config.updateGoals({ diamonds: { enabled: true, target: 8000, current: 0 } });
  assert.equal(goal(), 1000);
  assert.equal(config.getConfig().goals.diamonds.target, 8000);
});

test('el progreso se guarda solo, cada 30 s', async () => {
  liveSession._setTimingForTests({ saveEveryMs: 40 });
  const live = useLive({ roomId: '7450000000000000505' });
  controller.connectToTikTok('axelgp', io);
  assert.ok(await waitOnline());
  live.gift('fan9', GALAXY);
  await sleep(120);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'sesion-actual.json'), 'utf8'));
  assert.equal(saved.roomId, '7450000000000000505');
  assert.equal(saved.stats.totals.diamonds, 1000);
  assert.equal(saved.goals.diamonds, 1000);
  liveSession._setTimingForTests();
});

test('cerrar la app de golpe a mitad del LIVE y abrirla: sigue en 2.010', () => {
  const child = fileURLToPath(new URL('./helpers/sessionChild.mjs', import.meta.url));
  const childDir = fs.mkdtempSync(path.join(path.dirname(dir), 'streamsync-reinicio-'));
  const run = (phase) => {
    const r = spawnSync(process.execPath, [child, childDir, phase], { encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    const line = r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).at(-1);
    return JSON.parse(line);
  };
  assert.equal(run('antes').diamonds, 2010);
  const after = run('despues');
  assert.deepEqual(after, { diamonds: 2010, goal: 2010, topDonor: 'fan1', resumed: true });
});
