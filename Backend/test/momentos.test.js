// Tarea 3.2: mejores momentos.
// - Detecta los minutos donde comentarios, likes o entradas suben muy por
//   encima de lo normal EN ESE MISMO LIVE.
// - Suma los momentos marcados con el celular.
// - Dice el minuto exacto de la grabación (archivo de Streamlabs que se llama
//   con la hora en que empezó a grabar).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { useTempDataDir } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-de-prueba-momentos-0123456789';
const LIVE = '2026-12-20 20-00 @axelgp';
let dir;
let momentos;
let grabaciones;
let carpetaGrab;
const H = (h, m, s = 0) => new Date(2026, 11, 20, h, m, s).getTime();

// Un LIVE de 60 minutos con ruido normal y tres picos:
//   min 30: 40 comentarios (lo normal es ~5)
//   min 31: 1500 likes (lo normal es ~150)
//   min 45: 15 entradas (lo normal es 1 o 2)
//   min 10: 9 comentarios -> NO es un pico (un poco más de lo normal)
function minutos() {
  const filas = [];
  for (let m = 0; m < 60; m++) {
    let com = 4 + (m % 3);
    let likes = 100 + ((m * 37) % 100);
    let ent = 1 + (m % 2);
    if (m === 30) com = 40;
    if (m === 31) likes = 1500;
    if (m === 45) ent = 15;
    if (m === 10) com = 9;
    filas.push({ minuto: m, hora: H(20, m), espectadores: 100, entradas: ent, likes, comentarios: com, seguidores: 0, compartidos: 0, regalos: 0, monedas: 0 });
  }
  return filas;
}

const pad = (n) => String(n).padStart(2, '0');
function escribirLive() {
  const folder = path.join(dir, 'lives', LIVE);
  fs.mkdirSync(folder, { recursive: true });
  let txt = '﻿hora;espectadores;entradas;likes;comentarios;seguidores;compartidos;regalos;monedas\r\n';
  for (const f of minutos()) {
    txt += `20/12/2026 ${pad(20 + Math.floor(f.minuto / 60))}:${pad(f.minuto % 60)};${f.espectadores};${f.entradas};${f.likes};${f.comentarios};0;0;0;0\r\n`;
  }
  fs.writeFileSync(path.join(folder, 'minutos.csv'), txt);
  fs.writeFileSync(path.join(folder, 'momentos.csv'), '﻿hora;minuto del LIVE;nota\r\n20/12/2026 20:20:15;20;gané la ronda\r\n');
}

before(async () => {
  dir = useTempDataDir();
  momentos = await import('../services/mejoresMomentos.js');
  grabaciones = await import('../services/grabaciones.js');
  escribirLive();
  // Grabaciones: una empezó a las 19:58:30 y duró 45 min; otra a las 20:50:00, 20 min.
  carpetaGrab = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-grabaciones-'));
  fs.writeFileSync(path.join(carpetaGrab, '2026-12-20 19-58-30.mp4'), 'x');
  fs.writeFileSync(path.join(carpetaGrab, '2026-12-20 20-50-00.mp4'), 'x');
  fs.writeFileSync(path.join(carpetaGrab, 'otra cosa.mp4'), 'x');
  const duraciones = { '2026-12-20 19-58-30.mp4': 45 * 60, '2026-12-20 20-50-00.mp4': 20 * 60 };
  grabaciones._setDurationProbeForTests(async (file) => duraciones[path.basename(file)] ?? null);
});

after(() => fs.rmSync(carpetaGrab, { recursive: true, force: true }));

test('detecta los picos de ese LIVE y no el ruido', () => {
  const picos = momentos.detectarPicos(minutos());
  assert.deepEqual(
    picos.map((p) => [p.minuto, p.desdeMin, p.hastaMin, p.razones.map((r) => r.clave).join('+')]),
    [
      [30, 30, 31, 'comentarios+likes'],
      [45, 45, 45, 'entradas'],
    ],
  );
  const com = picos[0].razones.find((r) => r.clave === 'comentarios');
  assert.equal(com.valor, 40);
  assert.equal(com.normal, 5);
  assert.equal(com.veces, 8);
});

test('un LIVE tranquilo o muy corto no tiene picos inventados', () => {
  const tranquilo = minutos().map((m) => ({ ...m, comentarios: 5, likes: 150, entradas: 1 }));
  assert.deepEqual(momentos.detectarPicos(tranquilo), []);
  const vacio = minutos().map((m) => ({ ...m, comentarios: 0, likes: 0, entradas: 0 }));
  assert.deepEqual(momentos.detectarPicos(vacio), []);
  assert.deepEqual(momentos.detectarPicos(minutos().slice(0, 3)), []);
});

test('lee la carpeta de grabaciones de Streamlabs (solo esa línea)', () => {
  const ini = path.join(dir, 'basic.ini');
  fs.writeFileSync(
    ini,
    '[Output]\r\nMode=Advanced\r\n\r\n[SimpleOutput]\r\nFilePath=C:\\\\Users\\\\yo\\\\Videos\r\nRecFormat=mp4\r\n\r\n[AdvOut]\r\nRecFilePath=C:\\\\Users\\\\yo\\\\Videos\\\\grabaciones\r\nRecFormat=mkv\r\n',
  );
  grabaciones._setStreamlabsIniForTests(ini);
  assert.deepEqual(grabaciones.readStreamlabsRecordingFolder(), { carpeta: 'C:\\Users\\yo\\Videos\\grabaciones', formato: 'mkv' });
  fs.writeFileSync(ini, '[Output]\r\nMode=Simple\r\n[SimpleOutput]\r\nFilePath=C:\\\\Users\\\\yo\\\\Videos\r\nRecFormat=mp4\r\n');
  assert.deepEqual(grabaciones.readStreamlabsRecordingFolder(), { carpeta: 'C:\\Users\\yo\\Videos', formato: 'mp4' });
  grabaciones._setStreamlabsIniForTests(path.join(dir, 'no-existe.ini'));
  assert.equal(grabaciones.readStreamlabsRecordingFolder(), null);
});

test('la lista: picos + marcados, en orden, con el minuto de la grabación', async () => {
  grabaciones.setRecordingsFolder(carpetaGrab);
  const r = await momentos.getMomentos(LIVE);
  assert.equal(r.ok, true);
  assert.deepEqual(
    r.momentos.map((m) => [m.tipo, m.minuto]),
    [
      ['marcado', 20],
      ['pico', 30],
      ['pico', 45],
    ],
  );
  const [marcado, pico, tarde] = r.momentos;
  assert.equal(marcado.nota, 'gané la ronda');
  // 20:20:15 en una grabación que empezó a las 19:58:30 -> 0:21:45
  assert.equal(marcado.grabacion.archivo, '2026-12-20 19-58-30.mp4');
  assert.equal(marcado.grabacion.segundo, 21 * 60 + 45);
  assert.equal(marcado.grabacion.texto, '0:21:45');
  // 20:30 -> 0:31:30
  assert.equal(pico.grabacion.texto, '0:31:30');
  // 20:45 cae después de que acabó la primera (20:43:30) y antes de la segunda.
  assert.equal(tarde.grabacion, null);
  assert.match(tarde.sinGrabacion, /no hay grabación/i);
  assert.equal(r.grabaciones.carpeta, carpetaGrab);
  assert.equal(r.grabaciones.encontradas, 2);
});

test('la lista se guarda junto al LIVE para abrirla en Excel', async () => {
  const r = await momentos.exportMomentosCsv(LIVE);
  assert.equal(r.ok, true);
  const text = fs.readFileSync(r.archivo, 'utf8');
  assert.equal(path.basename(r.archivo), 'mejores-momentos.csv');
  const lines = text.slice(1).trim().split('\r\n');
  assert.equal(lines[0], 'hora;minuto del LIVE;qué pasó;archivo de la grabación;minuto de la grabación');
  assert.equal(lines[1], '20:20:15;20;Marcado: gané la ronda;2026-12-20 19-58-30.mp4;0:21:45');
  assert.equal(lines[2], '20:30:00;30;Comentarios x8, Likes x10;2026-12-20 19-58-30.mp4;0:31:30');
  assert.equal(lines[3], '20:45:00;45;Entradas x10;;sin grabación');
});

test('sin carpeta de grabaciones la lista sale igual, con el aviso', async () => {
  // La carpeta elegida ya no está (por ejemplo, un disco desconectado).
  const otra = path.join(carpetaGrab, 'disco-externo');
  fs.mkdirSync(otra);
  grabaciones.setRecordingsFolder(otra);
  fs.rmSync(otra, { recursive: true });
  const r = await momentos.getMomentos(LIVE);
  assert.equal(r.ok, true);
  assert.equal(r.momentos.length, 3);
  assert.ok(r.momentos.every((m) => m.grabacion === null));
  assert.match(r.grabaciones.aviso, /No encontré la carpeta/);
  grabaciones.setRecordingsFolder(carpetaGrab);
});

test('el panel la pide por el socket y puede cambiar la carpeta', async () => {
  const { startBackendServer, stopBackendServer } = await import('../server.js');
  const server = await startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  const panel = await connectSocket(`http://127.0.0.1:${server.port}`, { auth: { key: KEY } });
  try {
    const r = await panel.emitWithAck('verMomentos', LIVE);
    assert.equal(r.ok, true);
    assert.equal(r.momentos.length, 3);
    const mal = await panel.emitWithAck('updateCarpetaGrabaciones', { carpeta: 'C:\\no\\existe\\de-verdad' });
    assert.equal(mal.ok, false);
    assert.match(mal.error, /No encontré esa carpeta/);
    const bien = await panel.emitWithAck('updateCarpetaGrabaciones', { carpeta: carpetaGrab });
    assert.equal(bien.ok, true);
    const csv = await panel.emitWithAck('exportarMomentos', LIVE);
    assert.equal(csv.ok, true);
  } finally {
    panel.close();
    await stopBackendServer();
  }
});
