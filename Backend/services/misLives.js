// services/misLives.js
//
// «Mis LIVE»: lee lo que liveRecorder guardó de cada directo
// (lives/<fecha> @usuario/minutos.csv y momentos.csv) y lo resume:
// duración, pico y promedio de espectadores, entradas, seguidores, regalos,
// monedas... más los números de cada minuto para la gráfica.
//
// Solo lee esos archivos: nunca los cambia. Lo único que guarda es la
// etiqueta y la nota de cada LIVE, en mis-lives.json (con copia de seguridad
// como los demás ajustes).
import fs from 'fs';
import path from 'path';
import { readJson, writeJson, writeFileSafe } from '../config/storage.js';
import { getLivesDir, getRecordingFolder, csvRow } from './liveRecorder.js';
import { getCurrentLive } from './liveSession.js';

const FILE = 'mis-lives.json';
const BOM = '﻿';
const MAX_ETIQUETA = 40;
const MAX_NOTA = 500;
const NUMBERS = ['espectadores', 'entradas', 'likes', 'comentarios', 'seguidores', 'compartidos', 'regalos', 'monedas'];

let saved = null; // { version, notas: { [id]: { etiqueta, nota } } }
const cache = new Map(); // id -> { key, minutos, momentos }

// ---------- notas guardadas ----------

function load() {
  if (saved) return saved;
  const data = readJson(FILE, null);
  saved = {
    ...(data && typeof data === 'object' ? data : {}),
    version: 1,
    notas: data?.notas && typeof data.notas === 'object' ? data.notas : {},
  };
  return saved;
}

// Otros ajustes de «Mis LIVE» (por ejemplo, la carpeta de grabaciones).
export function getMisLivesSetting(key) {
  return load()[key];
}

export function updateMisLivesSetting(key, value) {
  const state = load();
  const next = { ...state, [key]: value };
  writeJson(FILE, next);
  saved = next;
  return value;
}

// Solo para pruebas.
export function _forgetForTests() {
  saved = null;
  cache.clear();
}

// ---------- lectura de los CSV ----------

// Un CSV como lo escribe liveRecorder: ";" como separador, comillas para los
// textos con ";" o comillas, y un apóstrofo delante de lo que Excel tomaría
// como fórmula.
export function parseCsv(text) {
  const rows = [];
  let rowCells = [];
  let cell = '';
  let quoted = false;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const pushCell = () => {
    rowCells.push(/^'[=+\-@\t]/.test(cell) ? cell.slice(1) : cell);
    cell = '';
  };
  for (; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ';') pushCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      pushCell();
      rows.push(rowCells);
      rowCells = [];
    } else cell += ch;
  }
  if (cell !== '' || rowCells.length) {
    pushCell();
    rows.push(rowCells);
  }
  return rows.filter((r) => r.some((c) => c !== ''));
}

// "25/12/2026 21:30" o "25/12/2026 21:30:15" (hora de Windows) -> milisegundos.
export function parseTime(text) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const [, d, mo, y, h, mi, s] = m.map(Number);
  const ms = new Date(y, mo - 1, d, h, mi, s || 0).getTime();
  return Number.isFinite(ms) ? ms : null;
}

async function readTable(file) {
  const rows = parseCsv(await fs.promises.readFile(file, 'utf8'));
  const header = (rows.shift() || []).map((h) => h.trim());
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const stamp = async (file) => {
  try {
    const s = await fs.promises.stat(file);
    return `${s.size}:${s.mtimeMs}`;
  } catch {
    return 'no';
  }
};

// El nombre de la carpeta es el «id» del LIVE. Solo vale una carpeta que
// esté directamente dentro de lives (nada de "..", ni rutas).
function folderOf(id) {
  const name = typeof id === 'string' ? id : '';
  if (!name || name !== path.basename(name) || name.startsWith('.') || /[\\/]/.test(name)) return null;
  const folder = path.join(getLivesDir(), name);
  try {
    return fs.statSync(folder).isDirectory() ? folder : null;
  } catch {
    return null;
  }
}

// Se lee sin bloquear: abrir «Mis LIVE» durante un LIVE no frena los eventos.
async function readLive(id, folder) {
  const minutosFile = path.join(folder, 'minutos.csv');
  const momentosFile = path.join(folder, 'momentos.csv');
  const key = `${await stamp(minutosFile)}|${await stamp(momentosFile)}`;
  const hit = cache.get(id);
  if (hit && hit.key === key) return hit;

  let minutos = [];
  let sinDatos = false;
  try {
    minutos = (await readTable(minutosFile))
      .map((r) => {
        const hora = parseTime(r.hora);
        if (hora == null) return null;
        const m = { hora };
        for (const n of NUMBERS) m[n] = Math.max(0, Math.round(Number(r[n]) || 0));
        return m;
      })
      .filter(Boolean)
      .sort((a, b) => a.hora - b.hora);
    const first = minutos[0]?.hora;
    for (const m of minutos) m.minuto = Math.round((m.hora - first) / 60_000);
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`No se pudo leer ${minutosFile}:`, err.message);
    sinDatos = true;
  }
  if (!minutos.length) sinDatos = true;

  let momentos = [];
  try {
    momentos = (await readTable(momentosFile))
      .map((r) => ({ hora: parseTime(r.hora), minuto: r['minuto del LIVE'] === '' ? null : Number(r['minuto del LIVE']), nota: r.nota || '' }))
      .filter((m) => m.hora != null);
  } catch {
    /* sin momentos marcados */
  }

  const entry = { key, minutos, momentos, sinDatos };
  cache.set(id, entry);
  return entry;
}

// ---------- resumen ----------

function summarize(id, data) {
  const { minutos, momentos, sinDatos } = data;
  const nota = load().notas[id] || {};
  const userMatch = / @(.+)$/.exec(id);
  const total = (n) => minutos.reduce((sum, m) => sum + m[n], 0);
  // Los primeros minutos, antes de que TikTok diga cuántos miran, salen en 0:
  // no cuentan para el promedio.
  const firstSeen = minutos.findIndex((m) => m.espectadores > 0);
  const watched = firstSeen < 0 ? [] : minutos.slice(firstSeen);
  const current = getCurrentLive();
  const recording = getRecordingFolder();

  return {
    id,
    usuario: userMatch ? userMatch[1].replace(/ \(\d+\)$/, '') : '',
    inicio: minutos[0]?.hora ?? null,
    fin: minutos.length ? minutos.at(-1).hora + 60_000 : null,
    duracionMin: minutos.length ? minutos.at(-1).minuto + 1 : 0,
    espectadoresPico: minutos.reduce((max, m) => Math.max(max, m.espectadores), 0),
    espectadoresPromedio: watched.length ? Math.round(watched.reduce((s, m) => s + m.espectadores, 0) / watched.length) : 0,
    entradas: total('entradas'),
    seguidores: total('seguidores'),
    likes: total('likes'),
    comentarios: total('comentarios'),
    compartidos: total('compartidos'),
    regalos: total('regalos'),
    monedas: total('monedas'),
    momentosMarcados: momentos.length,
    etiqueta: nota.etiqueta || '',
    nota: nota.nota || '',
    enCurso: !!(recording && current && !current.ended && path.basename(recording) === id),
    sinDatos,
  };
}

// Fecha del nombre de la carpeta ("2026-12-25 21-30 @usuario"), para ordenar
// también las que no tienen minutos.
function folderTime(id) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2})-(\d{2})/.exec(id);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime() : 0;
}

export async function listLives() {
  const base = getLivesDir();
  let names = [];
  try {
    names = (await fs.promises.readdir(base, { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
      .map((d) => d.name);
  } catch (err) {
    if (err.code !== 'ENOENT') throw new Error(`No se pudo leer la carpeta de tus LIVE: ${err.message}`);
  }
  const lives = [];
  for (const id of names) lives.push(summarize(id, await readLive(id, path.join(base, id))));
  lives.sort((a, b) => (b.inicio ?? folderTime(b.id)) - (a.inicio ?? folderTime(a.id)) || b.id.localeCompare(a.id));
  const etiquetas = [...new Set(lives.map((l) => l.etiqueta).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  return { ok: true, carpeta: base, lives, etiquetas };
}

export async function getLive(id) {
  const folder = folderOf(id);
  if (!folder) return { ok: false, error: 'No encontré ese LIVE.' };
  const data = await readLive(id, folder);
  return { ok: true, resumen: summarize(id, data), minutos: data.minutos, momentos: data.momentos };
}

const clean = (value, max) =>
  String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);

export function updateLiveNote(id, { etiqueta, nota } = {}) {
  if (!folderOf(id)) throw new Error('No encontré ese LIVE.');
  const state = load();
  const before = state.notas[id] || {};
  const next = {
    etiqueta: etiqueta === undefined ? before.etiqueta || '' : clean(etiqueta, MAX_ETIQUETA),
    nota: nota === undefined ? before.nota || '' : clean(nota, MAX_NOTA),
  };
  const notas = { ...state.notas };
  if (next.etiqueta || next.nota) notas[id] = next;
  else delete notas[id];
  writeJson(FILE, { ...state, notas });
  state.notas = notas;
  return { ok: true, ...next };
}

// ---------- tabla para Excel ----------

const pad = (n) => String(n).padStart(2, '0');
const dayText = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};
const hourText = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const EXPORT_COLUMNS = [
  ['fecha', (l) => (l.inicio == null ? '' : dayText(l.inicio))],
  ['hora de inicio', (l) => (l.inicio == null ? '' : hourText(l.inicio))],
  ['duración (min)', (l) => l.duracionMin],
  ['etiqueta', (l) => l.etiqueta],
  ['nota', (l) => l.nota],
  ['espectadores pico', (l) => l.espectadoresPico],
  ['espectadores promedio', (l) => l.espectadoresPromedio],
  ['entradas', (l) => l.entradas],
  ['seguidores', (l) => l.seguidores],
  ['likes', (l) => l.likes],
  ['comentarios', (l) => l.comentarios],
  ['compartidos', (l) => l.compartidos],
  ['regalos', (l) => l.regalos],
  ['monedas', (l) => l.monedas],
  ['momentos marcados', (l) => l.momentosMarcados],
  ['carpeta', (l) => l.id],
];

// Escribe lives/mis-lives.csv: un renglón por LIVE (el más nuevo primero),
// listo para abrir en Excel o pegar en la tabla de una prueba.
export async function exportLivesCsv() {
  const { lives, carpeta } = await listLives();
  const text =
    BOM +
    csvRow(EXPORT_COLUMNS.map(([name]) => name)) +
    lives
      .filter((l) => !l.sinDatos)
      .map((l) => csvRow(EXPORT_COLUMNS.map(([, get]) => get(l))))
      .join('');
  const archivo = path.join(carpeta, 'mis-lives.csv');
  writeFileSafe(archivo, text);
  return { ok: true, archivo, lives: lives.filter((l) => !l.sinDatos).length };
}
