// services/recortes.js
//
// «Recortes»: corta con ffmpeg los mejores momentos de tu grabación.
// - Cada recorte va de unos segundos antes a unos segundos después del
//   momento (tú eliges cuántos).
// - Puede tapar la zona de tu cámara o cortar ese lado del video.
// - Se guardan en tu PC, junto a tus grabaciones, en «Recortes StreamSync».
//   No se publica nada.
// - Cortar video gasta mucho procesador: durante un LIVE los recortes
//   esperan y empiezan solos cuando termina. Van de uno en uno y con
//   prioridad baja.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { findFfmpeg } from './ffmpeg.js';
import { getMisLivesSetting, updateMisLivesSetting } from './misLives.js';
import { getMomentos } from './mejoresMomentos.js';
import { getRecordingsFolder, listRecordings } from './grabaciones.js';
import { isLiveInProgress } from '../controllers/tiktokController.js';

const DEFAULTS = { antes: 40, despues: 20, camara: null, modo: 'tapar' };
const MAX_SEGUNDOS = 300;
const MAX_TRABAJOS = 30;
const ESPERA_LIVE_MS = 30_000;
const NO_FFMPEG = 'No encontré ffmpeg en tu PC. Instálalo con «winget install Gyan.FFmpeg» y vuelve a intentarlo.';
const CARPETA = 'Recortes StreamSync';

let jobs = []; // el más nuevo primero
let nextId = 1;
let running = null; // { job, kill }
let waitTimer = null;
let liveCheck = () => isLiveInProgress();

// ---------- ajustes ----------

export function getAjustesRecorte() {
  return { ...DEFAULTS, ...(getMisLivesSetting('recorte') || {}) };
}

function checkSegundos(v, nombre) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > MAX_SEGUNDOS) throw new Error(`Los segundos ${nombre} deben ser un número entre 0 y ${MAX_SEGUNDOS}.`);
  return n;
}

function checkCamara(c) {
  if (c === null) return null;
  const r = { x: Number(c?.x), y: Number(c?.y), w: Number(c?.w), h: Number(c?.h) };
  const ok =
    Object.values(r).every(Number.isFinite) && r.x >= 0 && r.y >= 0 && r.w >= 2 && r.h >= 2 && r.x + r.w <= 100.01 && r.y + r.h <= 100.01;
  if (!ok) throw new Error('La zona de la cámara no es válida: márcala otra vez sobre la imagen.');
  const round = (n) => Math.round(n * 100) / 100;
  return { x: round(r.x), y: round(r.y), w: round(Math.min(r.w, 100 - r.x)), h: round(Math.min(r.h, 100 - r.y)) };
}

export function updateAjustesRecorte(cambio = {}) {
  const next = getAjustesRecorte();
  if (cambio.antes !== undefined) next.antes = checkSegundos(cambio.antes, 'de antes');
  if (cambio.despues !== undefined) next.despues = checkSegundos(cambio.despues, 'de después');
  if (cambio.camara !== undefined) next.camara = checkCamara(cambio.camara);
  if (cambio.modo !== undefined) {
    if (!['tapar', 'recortar'].includes(cambio.modo)) throw new Error('Elige tapar o cortar la zona de la cámara.');
    next.modo = cambio.modo;
  }
  updateMisLivesSetting('recorte', next);
  return { ok: true, ...next };
}

// ---------- cuentas (sin ffmpeg) ----------

// El rectángulo más grande del video que no toca la cámara (en %).
export function zonaSinCamara(c) {
  const lados = [
    { x: 0, y: 0, w: c.x, h: 100 },
    { x: c.x + c.w, y: 0, w: 100 - (c.x + c.w), h: 100 },
    { x: 0, y: 0, w: 100, h: c.y },
    { x: 0, y: c.y + c.h, w: 100, h: 100 - (c.y + c.h) },
  ];
  return lados.reduce((best, l) => (l.w * l.h > best.w * best.h ? l : best));
}

const frac = (pct) => String(Math.round(pct * 100) / 10000);

function filtroCamara(camara, modo) {
  if (!camara) return null;
  if (modo === 'recortar') {
    const z = zonaSinCamara(camara);
    return `crop=trunc(iw*${frac(z.w)}/2)*2:trunc(ih*${frac(z.h)}/2)*2:trunc(iw*${frac(z.x)}):trunc(ih*${frac(z.y)})`;
  }
  return `drawbox=x=iw*${frac(camara.x)}:y=ih*${frac(camara.y)}:w=iw*${frac(camara.w)}:h=ih*${frac(camara.h)}:color=black:t=fill`;
}

// Las órdenes para ffmpeg. Se vuelve a codificar para que el corte caiga en
// el segundo exacto (copiar sin codificar solo corta en ciertos cuadros).
export function planearRecorte({ entrada, desde, hasta, salida, camara = null, modo = 'tapar' }) {
  const vf = filtroCamara(camara, modo);
  return [
    '-hide_banner',
    '-nostdin',
    '-y',
    '-ss',
    String(desde),
    '-i',
    entrada,
    '-t',
    String(Math.max(0.1, hasta - desde)),
    ...(vf ? ['-vf', vf] : []),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '20',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-b:a',
    '160k',
    '-movflags',
    '+faststart',
    salida,
  ];
}

// De qué segundo a qué segundo de la grabación va el recorte de un momento.
// Un pico dura sus minutos completos; un momento marcado es un instante.
export function ventana(momento, { antes, despues }) {
  const g = momento.grabacion;
  if (!g) return null;
  const largo = momento.tipo === 'pico' ? (momento.hastaMin - momento.desdeMin + 1) * 60 : 0;
  const fin = Number.isFinite(g.duracion) ? g.duracion : Infinity;
  return { desde: Math.max(0, g.segundo - antes), hasta: Math.min(fin, g.segundo + largo + despues) };
}

// ---------- ffmpeg de verdad ----------

function explicar(tail, code) {
  if (/No space left/i.test(tail)) return 'No hay espacio en el disco para guardar el recorte.';
  if (/Permission denied/i.test(tail)) return 'No hay permiso para guardar en la carpeta de recortes.';
  if (/No such file|does not exist/i.test(tail)) return 'No encontré la grabación (¿la moviste o borraste?).';
  if (/moov atom not found|Invalid data/i.test(tail)) return 'La grabación está incompleta o dañada (¿se sigue grabando?).';
  const last = tail.trim().split(/\r?\n/).filter(Boolean).at(-1) || `código ${code}`;
  return `ffmpeg no pudo cortar: ${last.slice(0, 200)}`;
}

function realRunner(args, { duracion, alAvanzar }) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return { promise: Promise.reject(new Error(NO_FFMPEG)), kill() {} };
  let proc;
  try {
    proc = spawn(ffmpeg, args, { windowsHide: true });
  } catch (err) {
    return { promise: Promise.reject(new Error(`No se pudo abrir ffmpeg: ${err.message}`)), kill() {} };
  }
  try {
    os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    /* sin permiso para bajar la prioridad: sigue igual */
  }
  let tail = '';
  const promise = new Promise((resolve, reject) => {
    proc.stderr.on('data', (chunk) => {
      tail = (tail + chunk).slice(-4000);
      const times = [...String(chunk).matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      const t = times.at(-1);
      if (t && duracion > 0) alAvanzar(Number(t[1]) * 3600 + Number(t[2]) * 60 + parseFloat(t[3]));
    });
    proc.on('error', (err) => reject(new Error(`No se pudo abrir ffmpeg: ${err.message}`)));
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(explicar(tail, code)))));
  });
  return { promise, kill: () => proc.kill() };
}

let runner = realRunner;

// ---------- la fila ----------

const pad = (n, w = 2) => String(n).padStart(w, '0');
const publico = (j) => ({
  id: j.id,
  live: j.live,
  clave: j.clave,
  tipo: j.tipo,
  minuto: j.minuto,
  estado: j.estado,
  progreso: j.progreso,
  detalle: j.detalle,
  archivo: j.archivo || null,
  carpeta: j.carpeta,
  desde: j.desde,
  hasta: j.hasta,
});

export function listRecortes() {
  return jobs.map(publico);
}

function nombreLibre(carpeta, base) {
  let file = path.join(carpeta, `${base}.mp4`);
  for (let n = 2; fs.existsSync(file); n++) file = path.join(carpeta, `${base} (${n}).mp4`);
  return file;
}

function pump() {
  clearTimeout(waitTimer);
  waitTimer = null;
  if (running) return;
  const next = [...jobs].reverse().find((j) => j.estado === 'esperando');
  if (!next) return;
  if (liveCheck()) {
    for (const j of jobs) if (j.estado === 'esperando') j.detalle = 'Espera a que termine el LIVE (cortar video gasta mucho procesador).';
    waitTimer = setTimeout(pump, ESPERA_LIVE_MS);
    waitTimer.unref?.();
    return;
  }
  start(next);
}

function start(job) {
  let salida;
  try {
    fs.mkdirSync(job.carpeta, { recursive: true });
    salida = nombreLibre(job.carpeta, job.base);
  } catch (err) {
    job.estado = 'error';
    job.detalle = `No se pudo crear la carpeta de recortes: ${err.message}`;
    setImmediate(pump);
    return;
  }
  job.estado = 'cortando';
  job.detalle = 'Cortando…';
  job.progreso = 0;
  const duracion = job.hasta - job.desde;
  const args = planearRecorte({ entrada: job.entrada, desde: job.desde, hasta: job.hasta, salida, camara: job.camara, modo: job.modo });
  const run = runner(args, {
    duracion,
    alAvanzar: (t) => {
      job.progreso = Math.max(0, Math.min(0.99, t / duracion));
    },
  });
  running = { job, kill: run.kill };
  run.promise
    .then(() => {
      if (job.estado === 'cancelado') throw new Error('cancelado');
      job.estado = 'listo';
      job.progreso = 1;
      job.archivo = salida;
      job.detalle = 'Listo';
    })
    .catch((err) => {
      try {
        fs.rmSync(salida, { force: true });
      } catch {
        /* nada que borrar */
      }
      if (job.estado !== 'cancelado') {
        job.estado = 'error';
        job.detalle = err.message;
      }
    })
    .finally(() => {
      running = null;
      pump();
    });
}

function enqueue(live, momento, ajustes) {
  const v = ventana(momento, ajustes);
  const d = new Date(momento.hora);
  const job = {
    id: String(nextId++),
    live,
    clave: momento.clave,
    tipo: momento.tipo,
    minuto: momento.minuto,
    entrada: momento.grabacion.ruta,
    carpeta: path.join(path.dirname(momento.grabacion.ruta), CARPETA, live),
    base: `${momento.tipo === 'marcado' ? 'marcado' : 'pico'} minuto ${pad(momento.minuto, 3)} (${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())})`,
    desde: v.desde,
    hasta: v.hasta,
    camara: ajustes.camara,
    modo: ajustes.modo,
    estado: 'esperando',
    progreso: 0,
    detalle: 'En la fila',
  };
  jobs.unshift(job);
  // Se olvidan los terminados más viejos (los archivos se quedan).
  while (jobs.length > MAX_TRABAJOS) {
    const i = jobs.findLastIndex((j) => j.estado !== 'esperando' && j.estado !== 'cortando');
    if (i < 0) break;
    jobs.splice(i, 1);
  }
  return job;
}

function puedeCortar() {
  if (runner === realRunner && !findFfmpeg()) return NO_FFMPEG;
  return null;
}

export async function recortar(live, clave) {
  const r = await getMomentos(live);
  if (!r.ok) return r;
  const momento = r.momentos.find((m) => m.clave === clave);
  if (!momento) return { ok: false, error: 'No encontré ese momento. Actualiza la lista y vuelve a intentarlo.' };
  if (!momento.grabacion) return { ok: false, error: momento.sinGrabacion || 'Ese momento no está en ninguna grabación.' };
  const problema = puedeCortar();
  if (problema) return { ok: false, error: problema };
  const job = enqueue(live, momento, getAjustesRecorte());
  pump();
  return { ok: true, recorte: publico(job) };
}

export async function recortarTodos(live) {
  const r = await getMomentos(live);
  if (!r.ok) return r;
  const problema = puedeCortar();
  if (problema) return { ok: false, error: problema };
  const ajustes = getAjustesRecorte();
  const enFila = new Set(jobs.filter((j) => j.live === live && (j.estado === 'esperando' || j.estado === 'cortando')).map((j) => j.clave));
  const nuevos = r.momentos.filter((m) => m.grabacion && !enFila.has(m.clave));
  for (const m of nuevos) enqueue(live, m, ajustes);
  pump();
  const sinGrabacion = r.momentos.filter((m) => !m.grabacion).length;
  return { ok: true, agregados: nuevos.length, sinGrabacion };
}

export function cancelarRecorte(id) {
  const job = jobs.find((j) => j.id === String(id));
  if (!job) return { ok: false, error: 'No encontré ese recorte.' };
  if (job.estado === 'esperando') {
    job.estado = 'cancelado';
    job.detalle = 'Cancelado';
    return { ok: true };
  }
  if (job.estado === 'cortando') {
    job.estado = 'cancelado';
    job.detalle = 'Cancelado';
    running?.kill();
    return { ok: true };
  }
  return { ok: false, error: 'Ese recorte ya terminó.' };
}

// Un cuadro de la grabación más reciente (para marcar dónde está la cámara).
export async function fotograma() {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return { ok: false, error: NO_FFMPEG };
  const { carpeta } = getRecordingsFolder();
  if (!carpeta) return { ok: false, error: 'Primero elige la carpeta de tus grabaciones.' };
  let recs;
  try {
    recs = await listRecordings(carpeta);
  } catch (err) {
    return { ok: false, error: `No se pudo leer la carpeta de grabaciones: ${err.message}` };
  }
  const rec = recs.filter((r) => r.duracionExacta).at(-1);
  if (!rec) return { ok: false, error: 'No encontré grabaciones terminadas en tu carpeta para mostrar un cuadro.' };
  const segundo = Math.min(60, Math.max(0, Math.floor((rec.fin - rec.inicio) / 2000)));
  return new Promise((resolve) => {
    const chunks = [];
    const proc = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-ss', String(segundo), '-i', rec.ruta, '-frames:v', '1', '-vf', 'scale=640:-2', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', '-'], {
      windowsHide: true,
    });
    const timer = setTimeout(() => proc.kill(), 20_000);
    proc.stdout.on('data', (c) => chunks.push(c));
    proc.on('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, error: 'No se pudo abrir ffmpeg.' });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const img = Buffer.concat(chunks);
      if (code !== 0 || !img.length) resolve({ ok: false, error: 'No se pudo sacar un cuadro de la grabación.' });
      else resolve({ ok: true, imagen: `data:image/jpeg;base64,${img.toString('base64')}`, archivo: rec.archivo });
    });
  });
}

// ---------- solo pruebas ----------

export function _setRunnerForTests(fn) {
  runner = fn || realRunner;
}
export function _realRunnerForTests(args, opts) {
  return realRunner(args, opts);
}
export function _setLiveCheckForTests(fn) {
  liveCheck = fn || (() => isLiveInProgress());
}
export function _pumpForTests() {
  pump();
}
export function _resetRecortesForTests() {
  running?.kill();
  running = null;
  clearTimeout(waitTimer);
  jobs = [];
}
