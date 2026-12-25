// services/grabaciones.js
//
// Dónde están tus grabaciones y qué minuto de cuál corresponde a una hora.
// Streamlabs nombra cada grabación con la hora en que empezó
// ("2026-12-24 20-18-04.mp4"), así que una hora del LIVE se convierte en
// «archivo + minuto».
//
// La carpeta sale de la configuración de Streamlabs (basic.ini). De ese
// archivo se leen SOLO el modo de salida y la carpeta/formato de grabación;
// nada más (ahí no está la clave de transmisión, pero igual no se toca).
import fs from 'fs';
import path from 'path';
import { getAppDataRoot } from '../config/paths.js';
import { getMisLivesSetting, updateMisLivesSetting } from './misLives.js';
import { probeDuration } from './ffmpeg.js';

const NAME = /^(\d{4})-(\d{2})-(\d{2})[ _](\d{2})-(\d{2})-(\d{2}).*\.(mp4|mkv|mov|flv|ts|m4v)$/i;
const WANTED = { Output: ['Mode'], AdvOut: ['RecFilePath', 'RecFormat'], SimpleOutput: ['FilePath', 'RecFormat'] };

let iniOverride = null;
let probe = probeDuration;
const durations = new Map(); // "ruta|tamaño|fecha" -> segundos o null

// Solo pruebas.
export function _setStreamlabsIniForTests(file) {
  iniOverride = file;
}
export function _setDurationProbeForTests(fn) {
  probe = fn || probeDuration;
  durations.clear();
}

const iniFile = () => iniOverride || path.join(getAppDataRoot(), 'slobs-client', 'basic.ini');
const pad = (n) => String(n).padStart(2, '0');
export const hms = (s) => `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(Math.floor(s % 60))}`;

export function readStreamlabsRecordingFolder() {
  let text;
  try {
    text = fs.readFileSync(iniFile(), 'utf8');
  } catch {
    return null;
  }
  const got = {};
  let section = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    const keys = WANTED[section];
    const eq = line.indexOf('=');
    if (!keys || eq < 0) continue;
    const key = line.slice(0, eq);
    if (keys.includes(key)) got[`${section}.${key}`] = line.slice(eq + 1).replace(/\\\\/g, '\\').trim();
  }
  const advanced = got['Output.Mode'] === 'Advanced';
  const carpeta = advanced ? got['AdvOut.RecFilePath'] : got['SimpleOutput.FilePath'];
  if (!carpeta) return null;
  return { carpeta, formato: (advanced ? got['AdvOut.RecFormat'] : got['SimpleOutput.RecFormat']) || 'mp4' };
}

// La carpeta elegida a mano manda; si no hay, la de Streamlabs.
export function getRecordingsFolder() {
  const elegida = getMisLivesSetting('grabaciones')?.carpeta;
  if (elegida) return { carpeta: elegida, origen: 'elegida' };
  const streamlabs = readStreamlabsRecordingFolder();
  if (streamlabs) return { carpeta: streamlabs.carpeta, origen: 'streamlabs' };
  return { carpeta: null, origen: null };
}

// Elegir la carpeta a mano. Vacío = volver a usar la de Streamlabs.
export function setRecordingsFolder(carpeta) {
  const value = typeof carpeta === 'string' ? carpeta.trim() : '';
  if (!value) {
    updateMisLivesSetting('grabaciones', { carpeta: null });
    return { ok: true, ...getRecordingsFolder() };
  }
  if (!path.isAbsolute(value)) throw new Error('Escribe la carpeta completa, por ejemplo C:\\Users\\tu-usuario\\Videos.');
  let stat = null;
  try {
    stat = fs.statSync(value);
  } catch {
    /* no existe */
  }
  if (!stat?.isDirectory()) throw new Error(`No encontré esa carpeta: ${value}`);
  updateMisLivesSetting('grabaciones', { carpeta: value });
  return { ok: true, carpeta: value, origen: 'elegida' };
}

// Grabaciones de la carpeta que tocan el rango [desde, hasta] (en ms).
// La duración exacta sale de ffmpeg; si no se puede (por ejemplo, se sigue
// grabando), se usa la hora de la última modificación del archivo.
export async function listRecordings(carpeta, { desde = -Infinity, hasta = Infinity } = {}) {
  const entries = await fs.promises.readdir(carpeta, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const m = entry.isFile() ? NAME.exec(entry.name) : null;
    if (!m) continue;
    const inicio = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
    const ruta = path.join(carpeta, entry.name);
    let stat;
    try {
      stat = await fs.promises.stat(ruta);
    } catch {
      continue;
    }
    const finAprox = Math.max(inicio, stat.mtimeMs);
    if (finAprox < desde || inicio > hasta) continue;
    const key = `${ruta}|${stat.size}|${stat.mtimeMs}`;
    if (!durations.has(key)) durations.set(key, await probe(ruta).catch(() => null));
    const duracion = durations.get(key);
    out.push({ archivo: entry.name, ruta, inicio, fin: duracion ? inicio + duracion * 1000 : finAprox, duracionExacta: !!duracion });
  }
  return out.sort((a, b) => a.inicio - b.inicio);
}

// Qué archivo y qué segundo corresponden a una hora (ms). null si a esa hora
// no se estaba grabando.
export function locate(ms, recordings) {
  const rec = recordings.find((r) => ms >= r.inicio && ms <= r.fin);
  if (!rec) return null;
  const segundo = Math.max(0, Math.round((ms - rec.inicio) / 1000));
  return { archivo: rec.archivo, ruta: rec.ruta, segundo, texto: hms(segundo), duracion: Math.round((rec.fin - rec.inicio) / 1000) };
}
