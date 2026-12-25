// Tarea 1.9: guardar los datos de cada LIVE.
// - Una carpeta por LIVE, con fecha y hora, dentro de la carpeta de datos.
// - Un archivo con todos los eventos y su hora.
// - Un CSV por minuto: espectadores, entradas, likes, comentarios,
//   seguidores, compartidos, regalos, monedas. Debe abrirse bien en Excel en
//   español (separador ";" y acentos bien).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive, GALAXY, ROSE } from './helpers/fakeTikTok.js';

let dir;
let io;
let controller;
let tiktokService;
let recorder;
let live;
let clock;

const BOM = '﻿';
const HEADER = 'hora;espectadores;entradas;likes;comentarios;seguidores;compartidos;regalos;monedas';

before(async () => {
  dir = useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  recorder = await import('../services/liveRecorder.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
  // Reloj de prueba: 25/12/2026 21:30:10 (hora local).
  clock = new Date(2026, 11, 25, 21, 30, 10).getTime();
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

const livesDir = () => path.join(dir, 'lives');
const folders = () => (fs.existsSync(livesDir()) ? fs.readdirSync(livesDir()).sort() : []);

beforeEach(() => io.clear());

test('cada LIVE tiene su carpeta con fecha y hora', async () => {
  await connect('7450000000000007001');
  assert.deepEqual(folders(), ['2026-12-25 21-30 @axelgp']);
  const folder = path.join(livesDir(), folders()[0]);
  assert.ok(fs.existsSync(path.join(folder, 'minutos.csv')));
  assert.ok(fs.existsSync(path.join(folder, 'eventos.csv')));
});

test('el archivo de eventos tiene cada evento con su hora', async () => {
  live.viewers(120);
  live.member('fan1');
  live.like('fan1', 15);
  live.chat('fan1', 'hola; qué tal "crack"');
  live.chat('troll', '=HIPERVINCULO("http://x")'); // no debe convertirse en fórmula
  live.follow('fan1');
  live.share('fan1');
  live.gift('fan1', GALAXY);
  live.gift('fan2', GALAXY);
  live.gift('fan3', ROSE, { repeatCount: 10 });
  await sleep(10);
  recorder.flushLiveRecord();

  const text = fs.readFileSync(path.join(livesDir(), folders()[0], 'eventos.csv'), 'utf8');
  assert.ok(text.startsWith(BOM), 'con BOM para que Excel lea los acentos');
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(lines[0], 'hora;tipo;usuario;detalle;cantidad;monedas');
  assert.equal(lines.length - 1, 10, 'un renglón por evento');
  assert.ok(lines.every((l, i) => i === 0 || l.startsWith('25/12/2026 21:30:')), 'cada evento con su hora');
  assert.ok(lines.includes('25/12/2026 21:30:10;comentario;fan1;"hola; qué tal ""crack""";;'));
  assert.ok(lines.some((l) => l.includes(";troll;\"'=HIPERVINCULO(")), 'el texto que empieza con = va como texto');
  assert.ok(lines.includes('25/12/2026 21:30:10;regalo;fan1;Galaxy;1;1000'));
  assert.ok(lines.includes('25/12/2026 21:30:10;regalo;fan3;Rose;10;10'));
});

test('el CSV por minuto: columnas en español, ";" y los números cuadran', async () => {
  clock += 60_000; // 21:31:10 -> se cierra el minuto 21:30
  recorder._tickForTests();
  live.like('fan1', 5);
  clock += 60_000; // 21:32:10 -> se cierra el minuto 21:31
  recorder._tickForTests();

  const text = fs.readFileSync(path.join(livesDir(), folders()[0], 'minutos.csv'), 'utf8');
  assert.ok(text.startsWith(BOM));
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(lines[0], HEADER);
  assert.equal(lines[1], '25/12/2026 21:30;120;1;15;2;1;1;12;2010');
  assert.equal(lines[2], '25/12/2026 21:31;120;0;5;0;0;0;0;0');
});

test('tras una caída sigue en la MISMA carpeta; otro LIVE, carpeta nueva', async () => {
  live.drop();
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(folders().length, 1, 'mismo LIVE, misma carpeta');

  clock = new Date(2026, 11, 26, 20, 0, 0).getTime();
  await connect('7450000000000007002');
  assert.deepEqual(folders(), ['2026-12-25 21-30 @axelgp', '2026-12-26 20-00 @axelgp']);
});

test('al terminar el LIVE se guarda el último minuto aunque no esté completo', async () => {
  live.gift('fan9', ROSE, { repeatCount: 3 });
  await sleep(10);
  clock += 20_000;
  live.end();
  const text = fs.readFileSync(path.join(livesDir(), '2026-12-26 20-00 @axelgp', 'minutos.csv'), 'utf8');
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(lines.at(-1), '26/12/2026 20:00;0;0;0;0;0;0;3;3');
});

test('superFan (posible suscripción) se guarda tal cual, para revisarlo en un LIVE real', async () => {
  clock = new Date(2026, 11, 27, 20, 0, 0).getTime();
  await connect('7450000000000007003');
  live.current().emit('superFan', { content: { displayType: 'ttlive_superFan' }, common: { msgId: '1' } });
  recorder.flushLiveRecord();
  const text = fs.readFileSync(path.join(livesDir(), '2026-12-27 20-00 @axelgp', 'eventos.csv'), 'utf8');
  assert.ok(text.includes(';superfan;'), text);
  // Y no dispara ninguna alerta (todavía no sabemos qué es exactamente).
  assert.equal(io.sent('subscribe').length, 0);
});
