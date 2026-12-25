// services/liveRecorder.js
//
// Guarda los datos de cada LIVE en la carpeta de datos:
//   lives/2026-12-25 21-30 @usuario/
//     eventos.csv   cada evento con su hora (comentarios, regalos, likes...)
//     minutos.csv   un renglón por minuto: espectadores, entradas, likes,
//                   comentarios, seguidores, compartidos, regalos, monedas
// Los dos archivos se abren bien en Excel en español: separador ";",
// acentos bien (UTF-8 con BOM) y fechas como 25/12/2026 21:30.
//
// Solo anota lo que ya contó StreamSync (sin repetidos y con cada seguidor
// una vez por LIVE), así que los números cuadran con las estadísticas.
import fs from 'fs';
import path from 'path';
import { getDataDir } from '../config/paths.js';
import { addNotice } from '../config/storage.js';
import { onTrack } from './statsTracker.js';
import { registerSessionPart } from './liveSession.js';
import { usuarioDe } from './tiktokCampos.js';

const BOM = '﻿';
const EOL = '\r\n';
const MINUTE_COLUMNS = ['hora', 'espectadores', 'entradas', 'likes', 'comentarios', 'seguidores', 'compartidos', 'regalos', 'monedas'];
const EVENT_COLUMNS = ['hora', 'tipo', 'usuario', 'detalle', 'cantidad', 'monedas'];
const FLUSH_EVERY_MS = 2000;
const MAX_GAP_MINUTES = 600; // si la app estuvo cerrada, como mucho 10 h de minutos vacíos

let clock = () => Date.now();
let folder = null; // carpeta del LIVE en curso
let bucket = null; // minuto en curso
let lastViewers = 0;
let startedAt = null; // cuándo empezó el LIVE en curso (para el minuto de los momentos)
let pending = []; // renglones de eventos aún sin escribir
let flushTimer = null;
let minuteTimer = null;
let failed = false;

// Solo para pruebas.
export function _setClockForTests(fn) {
  clock = fn || (() => Date.now());
}
export function _tickForTests() {
  roll();
}

export function getLivesDir() {
  return path.join(getDataDir(), 'lives');
}

// Carpeta del LIVE que se está guardando (o el último, si ya terminó).
export function getRecordingFolder() {
  return folder;
}

// ---------- formato ----------

const pad = (n) => String(n).padStart(2, '0');
const dateText = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
const minuteText = (ms) => {
  const d = new Date(ms);
  return `${dateText(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const secondText = (ms) => {
  const d = new Date(ms);
  return `${minuteText(ms)}:${pad(d.getSeconds())}`;
};
const minuteStart = (ms) => Math.floor(ms / 60_000) * 60_000;

// Un valor de CSV. Los textos del chat pueden traer ";" o comillas, y uno que
// empiece con = + - @ Excel lo tomaría como fórmula: se marca como texto.
function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value).replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t]/.test(text)) text = `'${text}`;
  return /[;"']/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const row = (values) => values.map(cell).join(';') + EOL;
// Para otras tablas que también se abren en Excel («Mis LIVE»).
export const csvRow = row;

function folderName(ms, username) {
  const d = new Date(ms);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}-${pad(d.getMinutes())}`;
  const user = String(username || '').replace(/[<>:"/\\|?*]/g, '').trim();
  return user ? `${date} @${user}` : date;
}

// ---------- escritura ----------

function report(err) {
  console.warn('No se pudo guardar el registro del LIVE:', err.message);
  if (!failed) addNotice('error', `No se pudo guardar el registro del LIVE: ${err.message}`);
  failed = true;
}

function append(file, text) {
  if (!folder) return;
  try {
    fs.appendFileSync(path.join(folder, file), text);
    failed = false;
  } catch (err) {
    report(err);
  }
}

function ensureFile(file, columns) {
  const full = path.join(folder, file);
  if (!fs.existsSync(full)) fs.writeFileSync(full, BOM + row(columns));
}

// Escribe los eventos pendientes. Durante el LIVE se hace cada 2 s sin
// frenar nada; al pausar o terminar, al momento.
export function flushLiveRecord() {
  if (!folder || pending.length === 0) return;
  const text = pending.join('');
  pending = [];
  append('eventos.csv', text);
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushLiveRecord();
  }, FLUSH_EVERY_MS);
  flushTimer.unref?.();
}

// ---------- minutos ----------

const newBucket = (minute) => ({
  minute,
  viewers: null,
  entradas: 0,
  likes: 0,
  comentarios: 0,
  seguidores: 0,
  compartidos: 0,
  regalos: 0,
  monedas: 0,
});

function writeBucket(b) {
  if (b.viewers != null) lastViewers = b.viewers;
  append('minutos.csv', row([
    minuteText(b.minute),
    b.viewers ?? lastViewers,
    b.entradas,
    b.likes,
    b.comentarios,
    b.seguidores,
    b.compartidos,
    b.regalos,
    b.monedas,
  ]));
}

// Cierra los minutos que ya pasaron (con renglones en 0 si no hubo nada).
function roll() {
  if (!folder || !bucket) return;
  const now = minuteStart(clock());
  if (now <= bucket.minute) return;
  writeBucket(bucket);
  let next = bucket.minute + 60_000;
  let gap = 0;
  while (next < now && gap < MAX_GAP_MINUTES) {
    writeBucket(newBucket(next));
    next += 60_000;
    gap++;
  }
  bucket = newBucket(now);
}

function startMinuteTimer() {
  stopMinuteTimer();
  const tick = () => {
    roll();
    minuteTimer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    minuteTimer.unref?.();
  };
  minuteTimer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
  minuteTimer.unref?.();
}

function stopMinuteTimer() {
  if (minuteTimer) {
    clearTimeout(minuteTimer);
    minuteTimer = null;
  }
}

// El minuto en curso, sin rellenar huecos (al terminar o al cambiar de LIVE).
function closeBucket() {
  if (bucket) writeBucket(bucket);
  bucket = null;
}

// ---------- eventos ----------

const isTikTok = (data) => !data?.platform || data.platform === 'tiktok';

function describe(type, data) {
  const user = data.uniqueId || '';
  switch (type) {
    case 'chat':
      return ['comentario', user, data.comment || '', null, null];
    case 'like':
      return ['like', user, '', data.likeCount || 1, null];
    case 'follow':
      return ['seguidor', user, '', null, null];
    case 'share':
      return ['compartido', user, '', null, null];
    case 'subscribe':
      return ['suscripción', user, '', null, null];
    case 'memberJoin':
      return ['entrada', user, '', null, null];
    case 'emote':
      return ['sticker', user, data.emoteId || '', null, null];
    case 'roomUser':
      return ['espectadores', '', '', data.viewerCount ?? 0, null];
    case 'gift': {
      const count = data.repeatCount || 1;
      const coins = (Number(data.diamondCount) || 0) * count;
      return ['regalo', user, data.giftName || '', count, coins];
    }
    default:
      return [type, user, '', null, null];
  }
}

function countInMinute(type, data) {
  if (!bucket || !isTikTok(data)) return;
  switch (type) {
    case 'chat':
      bucket.comentarios++;
      break;
    case 'like':
      bucket.likes += data.likeCount || 1;
      break;
    case 'follow':
      bucket.seguidores++;
      break;
    case 'share':
      bucket.compartidos++;
      break;
    case 'memberJoin':
      bucket.entradas++;
      break;
    case 'roomUser':
      if (data.viewerCount != null) bucket.viewers = data.viewerCount;
      break;
    case 'gift': {
      const count = data.repeatCount || 1;
      bucket.regalos += count;
      bucket.monedas += (Number(data.diamondCount) || 0) * count;
      break;
    }
    default:
      break;
  }
}

function record(type, data) {
  if (!folder) return;
  roll();
  const [tipo, usuario, detalle, cantidad, monedas] = describe(type, data || {});
  const platform = data?.platform && data.platform !== 'tiktok' ? ` (${data.platform})` : '';
  pending.push(row([secondText(clock()), tipo + platform, usuario, detalle, cantidad, monedas]));
  countInMinute(type, data || {});
  if (pending.length >= 500) flushLiveRecord();
  else scheduleFlush();
}

// Mensajes que todavía no sabemos interpretar (por ejemplo "superFan", que
// podría ser la suscripción): se guardan tal cual para revisarlos.
// Momento marcado con un botón (celular o Stream Deck). En un LIVE queda en
// eventos.csv (tipo «momento») y en momentos.csv con el minuto del LIVE. Sin
// LIVE de TikTok (por ejemplo, solo en Twitch) queda en
// lives/momentos-sin-live.csv. Nunca lanza: si no se puede guardar, avisa.
const MOMENT_COLUMNS = ['hora', 'minuto del LIVE', 'nota'];
export function recordMoment(nota = '') {
  const now = clock();
  const text = String(nota || '').slice(0, 200);
  if (folder) {
    const minuto = startedAt ? Math.max(0, Math.floor((now - startedAt) / 60_000)) : null;
    pending.push(row([secondText(now), 'momento', '', text || `minuto ${minuto} del LIVE`, minuto, null]));
    flushLiveRecord();
    try {
      ensureFile('momentos.csv', MOMENT_COLUMNS);
    } catch (err) {
      report(err);
    }
    append('momentos.csv', row([secondText(now), minuto, text]));
    return { minuto, enLive: true };
  }
  try {
    const base = getLivesDir();
    fs.mkdirSync(base, { recursive: true });
    const file = path.join(base, 'momentos-sin-live.csv');
    if (!fs.existsSync(file)) fs.writeFileSync(file, BOM + row(MOMENT_COLUMNS));
    fs.appendFileSync(file, row([secondText(now), null, text]));
  } catch (err) {
    report(err);
  }
  return { minuto: null, enLive: false };
}

export function recordRaw(tipo, data) {
  if (!folder) return;
  let detail = '';
  try {
    detail = JSON.stringify(data).slice(0, 2000);
  } catch {
    detail = String(data);
  }
  pending.push(row([secondText(clock()), tipo, usuarioDe(data?.user) || '', detail, null, null]));
  scheduleFlush();
}

onTrack(record);

// ---------- ciclo del LIVE (lo maneja liveSession) ----------

registerSessionPart('liveRecorder', {
  export() {
    return { folder, bucket, lastViewers };
  },
  import(data) {
    folder = data?.folder && fs.existsSync(data.folder) ? data.folder : null;
    bucket = data?.bucket || null;
    lastViewers = Number(data?.lastViewers) || 0;
  },
  reset() {
    // Otro LIVE: lo que quedaba del anterior se cierra en su carpeta.
    flushLiveRecord();
    closeBucket();
    folder = null;
    lastViewers = 0;
    startedAt = null;
  },
  begin({ username, startedAt: liveStart }) {
    startedAt = Number(liveStart) || startedAt || clock();
    try {
      if (!folder) {
        const base = getLivesDir();
        const name = folderName(clock(), username);
        let candidate = path.join(base, name);
        for (let n = 2; fs.existsSync(candidate); n++) candidate = path.join(base, `${name} (${n})`);
        fs.mkdirSync(candidate, { recursive: true });
        folder = candidate;
        console.log(`📁 Registro de este LIVE en ${folder}`);
      }
      ensureFile('minutos.csv', MINUTE_COLUMNS);
      ensureFile('eventos.csv', EVENT_COLUMNS);
      if (!bucket) bucket = newBucket(minuteStart(clock()));
      roll();
      startMinuteTimer();
    } catch (err) {
      report(err);
    }
  },
  pause() {
    flushLiveRecord();
  },
  end() {
    stopMinuteTimer();
    roll();
    flushLiveRecord();
    closeBucket();
  },
});
