// Tarea 3.1: «Mis LIVE».
// - Lista de directos con duración, pico y promedio de espectadores,
//   entradas, seguidores, regalos y monedas.
// - Los números por minuto para la gráfica.
// - Una nota o etiqueta por LIVE (por ejemplo «con música»).
// - Una tabla de todos los LIVE para Excel, sin copiar nada a mano.
// Los LIVE se graban de verdad con una conexión de TikTok simulada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive, GALAXY, ROSE } from './helpers/fakeTikTok.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-de-prueba-mis-lives-0123456789';
let dir;
let io;
let controller;
let tiktokService;
let recorder;
let misLives;
let live;
let clock;

before(async () => {
  dir = useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  recorder = await import('../services/liveRecorder.js');
  misLives = await import('../services/misLives.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
  clock = new Date(2026, 11, 20, 20, 0, 5).getTime();
  recorder._setClockForTests(() => clock);
});

after(() => controller.disconnectFromTikTok());

async function connect(roomId) {
  controller.disconnectFromTikTok();
  live = createFakeLive({ roomId });
  tiktokService.setConnectionFactory(live.factory);
  controller.connectToTikTok('axelgp', io);
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(io.sent('status').at(-1)?.status, 'online');
}

async function nextMinute() {
  await sleep(5);
  clock += 60_000;
  recorder._tickForTests();
}

// LIVE 1 (20/12 20:00, 3 minutos):
//   20:00  80 espectadores, 2 entradas, 1 seguidor, Galaxy (1000)
//   20:01 120 espectadores, 1 entrada, 10 rosas (10)
//   20:02 100 espectadores, 1 seguidor
// LIVE 2 (21/12 21:00, 2 minutos): 50 y 70 espectadores, 3 rosas
async function recordTwoLives() {
  await connect('7450000000000031001');
  live.viewers(80);
  live.member('ana');
  live.member('beto');
  live.follow('ana');
  live.gift('ana', GALAXY);
  live.chat('ana', 'hola');
  await nextMinute();
  live.viewers(120);
  live.member('caro');
  live.gift('beto', ROSE, { repeatCount: 10 });
  live.like('beto', 30);
  await nextMinute();
  live.viewers(100);
  live.follow('caro');
  await sleep(5);
  clock += 20_000;
  live.end();
  await sleep(5);

  clock = new Date(2026, 11, 21, 21, 0, 0).getTime();
  await connect('7450000000000031002');
  live.viewers(50);
  live.gift('dani', ROSE, { repeatCount: 3 });
  await nextMinute();
  live.viewers(70);
  await sleep(5);
  live.end();
  await sleep(5);
}

test('lista de mis LIVE con sus números (el más nuevo primero)', async () => {
  await recordTwoLives();
  const { lives } = (await misLives.listLives());
  assert.deepEqual(lives.map((l) => l.id), ['2026-12-21 21-00 @axelgp', '2026-12-20 20-00 @axelgp']);

  const uno = lives[1];
  assert.equal(uno.usuario, 'axelgp');
  assert.equal(uno.inicio, new Date(2026, 11, 20, 20, 0).getTime());
  assert.equal(uno.duracionMin, 3);
  assert.equal(uno.espectadoresPico, 120);
  assert.equal(uno.espectadoresPromedio, 100);
  assert.equal(uno.entradas, 3);
  assert.equal(uno.seguidores, 2);
  assert.equal(uno.regalos, 11);
  assert.equal(uno.monedas, 1010);
  assert.equal(uno.comentarios, 1);
  assert.equal(uno.likes, 30);
  assert.equal(uno.enCurso, false);

  const dos = lives[0];
  assert.equal(dos.duracionMin, 2);
  assert.equal(dos.espectadoresPico, 70);
  assert.equal(dos.espectadoresPromedio, 60);
  assert.equal(dos.monedas, 3);
});

test('los números por minuto para la gráfica', async () => {
  const detalle = await misLives.getLive('2026-12-20 20-00 @axelgp');
  assert.equal(detalle.ok, true);
  assert.deepEqual(
    detalle.minutos.map((m) => [m.minuto, m.espectadores, m.entradas, m.seguidores, m.monedas]),
    [
      [0, 80, 2, 1, 1000],
      [1, 120, 1, 0, 10],
      [2, 100, 0, 1, 0],
    ],
  );
  assert.equal(detalle.minutos[1].hora, new Date(2026, 11, 20, 20, 1).getTime());
  assert.equal(detalle.resumen.monedas, 1010);
});

test('los primeros minutos sin espectadores no bajan el promedio', async () => {
  const folder = path.join(dir, 'lives', '2026-12-22 18-00 @axelgp');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, 'minutos.csv'),
    '﻿hora;espectadores;entradas;likes;comentarios;seguidores;compartidos;regalos;monedas\r\n' +
      '22/12/2026 18:00;0;0;0;0;0;0;0;0\r\n' +
      '22/12/2026 18:01;40;0;0;0;0;0;0;0\r\n' +
      '22/12/2026 18:02;60;0;0;0;0;0;0;0\r\n',
  );
  const uno = (await misLives.listLives()).lives.find((l) => l.id === '2026-12-22 18-00 @axelgp');
  assert.equal(uno.duracionMin, 3);
  assert.equal(uno.espectadoresPromedio, 50);
  fs.rmSync(folder, { recursive: true });
});

test('una etiqueta y una nota por LIVE, guardadas', async () => {
  const r = misLives.updateLiveNote('2026-12-20 20-00 @axelgp', { etiqueta: 'con música', nota: 'Lofi bajito' });
  assert.equal(r.ok, true);
  const uno = (await misLives.listLives()).lives.find((l) => l.id === '2026-12-20 20-00 @axelgp');
  assert.equal(uno.etiqueta, 'con música');
  assert.equal(uno.nota, 'Lofi bajito');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'mis-lives.json'), 'utf8'));
  assert.equal(saved.version, 1);
  assert.equal(saved.notas['2026-12-20 20-00 @axelgp'].etiqueta, 'con música');
  // Las etiquetas usadas, para elegirlas rápido.
  assert.deepEqual((await misLives.listLives()).etiquetas, ['con música']);
});

test('no se puede tocar nada fuera de la carpeta de mis LIVE', async () => {
  for (const id of ['..', '../datos', 'a/b', 'a\\b', '', 'no-existe']) {
    assert.equal((await misLives.getLive(id)).ok, false, id);
    assert.throws(() => misLives.updateLiveNote(id, { etiqueta: 'x' }), /No encontré ese LIVE/, id);
  }
});

test('una carpeta sin minutos.csv no rompe la lista', async () => {
  const folder = path.join(dir, 'lives', '2026-12-23 10-00 @axelgp');
  fs.mkdirSync(folder, { recursive: true });
  const { lives } = (await misLives.listLives());
  const vacio = lives.find((l) => l.id === '2026-12-23 10-00 @axelgp');
  assert.equal(vacio.sinDatos, true);
  assert.equal(vacio.duracionMin, 0);
  fs.rmSync(folder, { recursive: true });
});

test('la tabla para Excel: un renglón por LIVE con su etiqueta', async () => {
  const r = await misLives.exportLivesCsv();
  assert.equal(r.ok, true);
  assert.equal(r.archivo, path.join(dir, 'lives', 'mis-lives.csv'));
  const text = fs.readFileSync(r.archivo, 'utf8');
  assert.ok(text.startsWith('﻿'), 'con BOM para los acentos en Excel');
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(
    lines[0],
    'fecha;hora de inicio;duración (min);etiqueta;nota;espectadores pico;espectadores promedio;entradas;seguidores;likes;comentarios;compartidos;regalos;monedas;momentos marcados;carpeta',
  );
  assert.equal(lines.length, 3);
  assert.equal(lines[2], '20/12/2026;20:00;3;con música;Lofi bajito;120;100;3;2;30;1;0;11;1010;0;2026-12-20 20-00 @axelgp');
  assert.equal(lines[1], '21/12/2026;21:00;2;;;70;60;0;0;0;0;0;3;3;0;2026-12-21 21-00 @axelgp');
});

test('el panel la pide por el socket; una página sin clave no la ve', async () => {
  const { startBackendServer, stopBackendServer } = await import('../server.js');
  const server = await startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  const base = `http://127.0.0.1:${server.port}`;
  const panel = await connectSocket(base, { auth: { key: KEY } });
  const pagina = await connectSocket(base, {});
  try {
    const lista = await panel.emitWithAck('verMisLives');
    assert.equal(lista.ok, true);
    assert.equal(lista.lives.length, 2);
    const detalle = await panel.emitWithAck('verLive', '2026-12-21 21-00 @axelgp');
    assert.equal(detalle.minutos.length, 2);
    const nota = await panel.emitWithAck('updateNotaLive', { id: '2026-12-21 21-00 @axelgp', etiqueta: 'sin música' });
    assert.equal(nota.ok, true);
    const mal = await panel.emitWithAck('updateNotaLive', { id: '../x', etiqueta: 'x' });
    assert.equal(mal.ok, false);
    assert.match(mal.error, /No encontré ese LIVE/);
    const tabla = await panel.emitWithAck('exportarMisLives');
    assert.equal(tabla.ok, true);

    const negado = await pagina.emitWithAck('verMisLives');
    assert.equal(negado.ok, false);
  } finally {
    panel.close();
    pagina.close();
    await stopBackendServer();
  }
});
