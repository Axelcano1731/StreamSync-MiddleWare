// Tarea 3.3: recortes.
// - Desde la lista de mejores momentos, corta con ffmpeg los pedazos de la
//   grabación.
// - Puede dejar por fuera la zona de la cámara (taparla o cortar ese lado).
// - No publica nada: solo guarda archivos en tu PC.
// - Nunca corta durante un LIVE (gasta mucho procesador): espera a que acabe.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { useTempDataDir, sleep } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-de-prueba-recortes-0123456789';
const LIVE = '2026-12-20 20-00 @axelgp';
let dir;
let recortes;
let grabaciones;
let ffmpeg;
let carpetaGrab;
const pad = (n) => String(n).padStart(2, '0');

function escribirLive() {
  const folder = path.join(dir, 'lives', LIVE);
  fs.mkdirSync(folder, { recursive: true });
  let txt = '﻿hora;espectadores;entradas;likes;comentarios;seguidores;compartidos;regalos;monedas\r\n';
  for (let m = 0; m < 30; m++) txt += `20/12/2026 20:${pad(m)};100;1;150;${m === 12 ? 60 : 5};0;0;0;0\r\n`;
  fs.writeFileSync(path.join(folder, 'minutos.csv'), txt);
  fs.writeFileSync(path.join(folder, 'momentos.csv'), '﻿hora;minuto del LIVE;nota\r\n20/12/2026 20:05:30;5;\r\n');
}

before(async () => {
  dir = useTempDataDir();
  recortes = await import('../services/recortes.js');
  grabaciones = await import('../services/grabaciones.js');
  ffmpeg = await import('../services/ffmpeg.js');
  escribirLive();
  // La grabación empezó a las 19:59:00 y dura 40 min.
  carpetaGrab = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-recortes-'));
  fs.writeFileSync(path.join(carpetaGrab, '2026-12-20 19-59-00.mp4'), 'x');
  grabaciones._setDurationProbeForTests(async () => 40 * 60);
  grabaciones.setRecordingsFolder(carpetaGrab);
});

after(() => {
  recortes._resetRecortesForTests();
  fs.rmSync(carpetaGrab, { recursive: true, force: true });
});

test('la zona sin cámara: el lado más grande que no la toca', () => {
  // Cámara abajo a la derecha: queda la parte izquierda (75 % de ancho).
  assert.deepEqual(recortes.zonaSinCamara({ x: 75, y: 70, w: 25, h: 30 }), { x: 0, y: 0, w: 75, h: 100 });
  // Cámara arriba en una franja: queda la parte de abajo.
  assert.deepEqual(recortes.zonaSinCamara({ x: 0, y: 0, w: 100, h: 20 }), { x: 0, y: 20, w: 100, h: 80 });
});

test('las órdenes para ffmpeg: tramo exacto y la cámara tapada o fuera', () => {
  const base = { entrada: 'C:\\g\\a.mp4', desde: 100, hasta: 160, salida: 'C:\\g\\r\\b.mp4' };
  const sin = recortes.planearRecorte({ ...base, camara: null });
  assert.deepEqual(sin.slice(sin.indexOf('-ss'), sin.indexOf('-ss') + 6), ['-ss', '100', '-i', 'C:\\g\\a.mp4', '-t', '60']);
  assert.ok(!sin.includes('-vf'));
  assert.equal(sin.at(-1), 'C:\\g\\r\\b.mp4');

  const tapar = recortes.planearRecorte({ ...base, camara: { x: 75, y: 70, w: 25, h: 30 }, modo: 'tapar' });
  assert.match(tapar[tapar.indexOf('-vf') + 1], /^drawbox=x=iw\*0\.75:y=ih\*0\.7:w=iw\*0\.25:h=ih\*0\.3:color=black:t=fill$/);
  const cortar = recortes.planearRecorte({ ...base, camara: { x: 75, y: 70, w: 25, h: 30 }, modo: 'recortar' });
  assert.match(cortar[cortar.indexOf('-vf') + 1], /^crop=/);
});

test('el tramo de cada momento, dentro de la grabación', async () => {
  const { momentos } = await (await import('../services/mejoresMomentos.js')).getMomentos(LIVE);
  const [marcado, pico] = momentos;
  assert.equal(marcado.tipo, 'marcado');
  assert.equal(pico.tipo, 'pico');
  const ajustes = { antes: 40, despues: 20 };
  // Marcado a las 20:05:30 = 6:30 de la grabación: de 5:50 a 6:50.
  assert.deepEqual(recortes.ventana(marcado, ajustes), { desde: 350, hasta: 410 });
  // Pico en el minuto 20:12 (13:00 de la grabación): de 12:20 a 14:20 (el minuto entero + 20 s).
  assert.deepEqual(recortes.ventana(pico, ajustes), { desde: 740, hasta: 860 });
  // Nunca antes del inicio ni después del final.
  assert.deepEqual(recortes.ventana({ ...marcado, grabacion: { ...marcado.grabacion, segundo: 10, duracion: 30 } }, ajustes), { desde: 0, hasta: 30 });
});

test('ajustes: se guardan y se revisan', () => {
  const r = recortes.updateAjustesRecorte({ antes: 30, despues: 15, camara: { x: 70, y: 65, w: 30, h: 35 }, modo: 'recortar' });
  assert.equal(r.ok, true);
  assert.deepEqual(recortes.getAjustesRecorte(), { antes: 30, despues: 15, camara: { x: 70, y: 65, w: 30, h: 35 }, modo: 'recortar' });
  assert.throws(() => recortes.updateAjustesRecorte({ antes: -5 }), /segundos/);
  assert.throws(() => recortes.updateAjustesRecorte({ camara: { x: 90, y: 0, w: 30, h: 10 } }), /zona de la cámara/);
  assert.throws(() => recortes.updateAjustesRecorte({ modo: 'publicar' }), /tapar o cortar/);
  recortes.updateAjustesRecorte({ antes: 40, despues: 20, camara: null, modo: 'tapar' });
});

test('la fila de recortes: uno a la vez, con avance, y nunca durante un LIVE', async () => {
  let enVivo = true;
  recortes._setLiveCheckForTests(() => enVivo);
  const corridas = [];
  recortes._setRunnerForTests((args, { duracion, alAvanzar }) => {
    corridas.push(args);
    let cancel = false;
    return {
      promise: (async () => {
        for (let i = 1; i <= 4 && !cancel; i++) {
          await sleep(5);
          alAvanzar((duracion * i) / 4);
        }
        if (cancel) throw new Error('cancelado');
        fs.writeFileSync(args.at(-1), 'video');
      })(),
      kill: () => {
        cancel = true;
      },
    };
  });

  const { momentos } = await (await import('../services/mejoresMomentos.js')).getMomentos(LIVE);
  const uno = await recortes.recortar(LIVE, momentos[0].clave);
  assert.equal(uno.ok, true);
  await sleep(30);
  assert.equal(recortes.listRecortes()[0].estado, 'esperando');
  assert.match(recortes.listRecortes()[0].detalle, /termine el LIVE/);
  assert.equal(corridas.length, 0, 'no corta mientras estás en vivo');

  enVivo = false;
  recortes._pumpForTests();
  for (let i = 0; i < 100 && recortes.listRecortes()[0].estado !== 'listo'; i++) await sleep(5);
  const listo = recortes.listRecortes()[0];
  assert.equal(listo.estado, 'listo');
  assert.equal(listo.progreso, 1);
  assert.equal(path.dirname(listo.archivo), path.join(carpetaGrab, 'Recortes StreamSync', LIVE));
  assert.match(path.basename(listo.archivo), /^marcado minuto 005 \(20-05-30\)\.mp4$/);

  // Otra vez el mismo: no pisa el anterior.
  await recortes.recortar(LIVE, momentos[0].clave);
  for (let i = 0; i < 100 && recortes.listRecortes()[0].estado !== 'listo'; i++) await sleep(5);
  assert.match(path.basename(recortes.listRecortes()[0].archivo), /\(2\)\.mp4$/);

  // Todos: uno detrás de otro.
  const todos = await recortes.recortarTodos(LIVE);
  assert.equal(todos.ok, true);
  assert.equal(todos.agregados, 2);
  for (let i = 0; i < 200 && recortes.listRecortes().some((r) => r.estado !== 'listo'); i++) await sleep(5);
  assert.ok(recortes.listRecortes().every((r) => r.estado === 'listo'));
});

test('cancelar un recorte', async () => {
  recortes._setLiveCheckForTests(() => true);
  const { momentos } = await (await import('../services/mejoresMomentos.js')).getMomentos(LIVE);
  const r = await recortes.recortar(LIVE, momentos[1].clave);
  const c = recortes.cancelarRecorte(r.recorte.id);
  assert.equal(c.ok, true);
  assert.equal(recortes.listRecortes().find((x) => x.id === r.recorte.id).estado, 'cancelado');
  recortes._setLiveCheckForTests(() => false);
});

test('sin ffmpeg o sin grabación lo dice en pantalla', async () => {
  const { momentos } = await (await import('../services/mejoresMomentos.js')).getMomentos(LIVE);
  ffmpeg._setFfmpegForTests(null);
  recortes._setRunnerForTests(null);
  const r = await recortes.recortar(LIVE, momentos[0].clave);
  assert.equal(r.ok, false);
  assert.match(r.error, /No encontré ffmpeg/);
  ffmpeg._setFfmpegForTests(undefined);
  const mal = await recortes.recortar(LIVE, 'no-existe');
  assert.equal(mal.ok, false);
  assert.match(mal.error, /No encontré ese momento/);
});

// Con el ffmpeg de verdad (si está instalado): corta un video de prueba y
// revisa que dure lo pedido y que la zona de la cámara quede negra.
const real = ffmpeg_ok();
function ffmpeg_ok() {
  try {
    return spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
}

test('con ffmpeg de verdad: dura lo pedido y la cámara queda tapada', { skip: !real && 'ffmpeg no está instalado' }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ss-ffmpeg-'));
  try {
    const video = path.join(tmp, 'prueba.mp4');
    const make = spawnSync(
      ffmpeg.findFfmpeg(),
      ['-hide_banner', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video],
      { windowsHide: true },
    );
    assert.equal(make.status, 0, 'se pudo crear el video de prueba');

    const salida = path.join(tmp, 'recorte.mp4');
    const camara = { x: 75, y: 70, w: 25, h: 30 };
    const { promise } = recortes._realRunnerForTests(recortes.planearRecorte({ entrada: video, desde: 2, hasta: 4, salida, camara, modo: 'tapar' }), { duracion: 2, alAvanzar: () => {} });
    await promise;
    const dur = await ffmpeg.probeDuration(salida);
    assert.ok(Math.abs(dur - 2) < 0.15, `dura ${dur} s`);

    // Brillo promedio de la zona de la cámara y de otra zona.
    const brillo = (crop) => {
      const r = spawnSync(ffmpeg.findFfmpeg(), ['-hide_banner', '-ss', '1', '-i', salida, '-frames:v', '1', '-vf', `${crop},scale=1:1`, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { windowsHide: true });
      return r.stdout[0];
    };
    assert.ok(brillo('crop=iw*0.2:ih*0.25:iw*0.78:ih*0.72') < 25, 'la cámara queda negra');
    assert.ok(brillo('crop=iw*0.3:ih*0.3:iw*0.1:ih*0.1') > 40, 'el resto se ve');

    const cortado = path.join(tmp, 'cortado.mp4');
    await recortes._realRunnerForTests(recortes.planearRecorte({ entrada: video, desde: 0, hasta: 1, salida: cortado, camara, modo: 'recortar' }), { duracion: 1, alAvanzar: () => {} }).promise;
    const info = spawnSync(ffmpeg.findFfmpeg(), ['-hide_banner', '-i', cortado], { windowsHide: true }).stderr.toString();
    assert.match(info, /480x360/, 'sin la franja de la cámara: 75 % del ancho');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('el panel pide recortes por el socket', async () => {
  recortes._setRunnerForTests((args) => ({ promise: Promise.resolve(fs.writeFileSync(args.at(-1), 'v')), kill() {} }));
  recortes._setLiveCheckForTests(() => false);
  const { startBackendServer, stopBackendServer } = await import('../server.js');
  const server = await startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  const panel = await connectSocket(`http://127.0.0.1:${server.port}`, { auth: { key: KEY } });
  const pagina = await connectSocket(`http://127.0.0.1:${server.port}`);
  try {
    const { momentos } = await panel.emitWithAck('verMomentos', LIVE);
    const r = await panel.emitWithAck('recortar', { id: LIVE, clave: momentos[0].clave });
    assert.equal(r.ok, true);
    const lista = await panel.emitWithAck('verRecortes');
    assert.ok(lista.recortes.length >= 1);
    const aj = await panel.emitWithAck('updateAjustesRecorte', { antes: 10 });
    assert.equal(aj.ok, true);
    assert.equal((await panel.emitWithAck('verRecortes')).ajustes.antes, 10);
    const negado = await pagina.emitWithAck('recortar', { id: LIVE, clave: momentos[0].clave });
    assert.equal(negado.ok, false);
  } finally {
    panel.close();
    pagina.close();
    await stopBackendServer();
  }
});
