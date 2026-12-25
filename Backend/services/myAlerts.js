// services/myAlerts.js
//
// «Mis alertas»: la página de alertas propia (HTML, alertas.js, textos.js,
// videos y sonidos), servida por StreamSync.
//
// - Importar copia la carpeta a <datos>/mis-alertas/. La carpeta original no
//   se toca. Si ya había una copia, la anterior se guarda en
//   <datos>/copias/mis-alertas/<fecha>/ (las 3 últimas).
// - Frases, volumen, «asomarse» y qué alertas están encendidas se guardan en
//   <datos>/misAlertas.json y se editan desde el panel. La primera vez se
//   toman del textos.js de la carpeta, LEYÉNDOLO (nunca se corre su código).
// - StreamSync sirve los archivos tal cual en /mis-alertas/...; textos.js se
//   arma con los ajustes del panel, y a cada página .html se le agrega un
//   script pequeño (/mis-alertas/_streamsync/puente.js) después de alertas.js.
//   El diseño no cambia.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDataDir } from '../config/paths.js';
import { readJson, writeJson } from '../config/storage.js';

const SETTINGS = 'misAlertas.json';
const MAX_FILES = 300;
const MAX_TOTAL_BYTES = 500 * 1024 * 1024;
const MAX_TEXT = 200;
const KEEP_COPIES = 3;
export const BRIDGE_TAG = '<script src="/mis-alertas/_streamsync/puente.js"></script>';

let ioRef = null;
let settings = null;

export function initMyAlerts(io) {
  ioRef = io;
}

export function getMyAlertsDir() {
  return path.join(getDataDir(), 'mis-alertas');
}

// Carpeta que se sugiere al importar (si existe).
export function suggestedSource() {
  const guess = path.join(os.homedir(), 'Videos', 'OBS', 'alertas');
  return fs.existsSync(guess) ? guess : '';
}

// ---- Leer textos.js y alertas.js sin correr su código ----

function unescape(text) {
  return text.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', u00a0: '\u00a0' })[c] ?? c);
}

// const TEXTOS = { clave: 'frase', otra: "frase", volumen: 0.9, ... }
export function parseTextos(code) {
  const out = {};
  code = String(code || '');
  // Empieza en «TEXTOS = {» (los comentarios de arriba pueden tener llaves,
  // como «{regalo}»).
  const head = /TEXTOS\s*=\s*\{/.exec(code);
  const start = head ? head.index + head[0].length - 1 : code.indexOf('{');
  if (start < 0) return out;
  // Solo el primer objeto { ... } (lo que sigue a «const TEXTOS =»).
  let depth = 0;
  let end = -1;
  let quote = null;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '/' && code[i + 1] === '/') i = code.indexOf('\n', i) < 0 ? code.length : code.indexOf('\n', i);
    else if (ch === '/' && code[i + 1] === '*') i = code.indexOf('*/', i + 2) < 0 ? code.length : code.indexOf('*/', i + 2) + 1;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  const body = code.slice(start + 1, end < 0 ? code.length : end);
  const pair = /([A-Za-z_$][\w$]*)\s*:\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`([^`]*)`|(-?(?:\d+\.?\d*|\.\d+)))/g;
  // Quita los comentarios fuera de las comillas antes de buscar pares.
  const clean = body.replace(/('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`[^`]*`)|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str || '');
  for (const m of clean.matchAll(pair)) {
    const [, key, s1, s2, s3, num] = m;
    if (Object.keys(out).length >= 100) break;
    if (num !== undefined) out[key] = Number(num);
    else out[key] = unescape(s1 ?? s2 ?? s3 ?? '').slice(0, MAX_TEXT);
  }
  return out;
}

// Tipos de alerta de la página: las claves de «const ALERTAS = { … }».
export function parseTipos(code) {
  const at = String(code || '').search(/const\s+ALERTAS\s*=\s*\{/);
  if (at < 0) return [];
  const body = code.slice(at, code.indexOf('};', at) < 0 ? undefined : code.indexOf('};', at));
  const tipos = [];
  for (const m of body.matchAll(/^\s*([A-Za-z_$][\w$]*)\s*:\s*\{/gm)) tipos.push(m[1]);
  return tipos.slice(0, 30);
}

// ---- Ajustes ----

function load() {
  if (settings) return settings;
  const raw = readJson(SETTINGS, {});
  settings = {
    origen: typeof raw.origen === 'string' ? raw.origen : null,
    importadoEn: Number(raw.importadoEn) || null,
    paginas: Array.isArray(raw.paginas) ? raw.paginas.filter((p) => typeof p === 'string') : [],
    tipos: Array.isArray(raw.tipos) ? raw.tipos.filter((t) => typeof t === 'string') : [],
    encendido: raw.encendido !== false,
    textos: raw.textos && typeof raw.textos === 'object' ? raw.textos : {},
    apagadas: raw.apagadas && typeof raw.apagadas === 'object' ? raw.apagadas : {},
    regaloGrande: clampBig(raw.regaloGrande) ?? DEFAULT_BIG_GIFT,
  };
  return settings;
}

function save(next) {
  writeJson(SETTINGS, next);
  settings = next;
}

// Lo que necesita la página (y el panel para editar).
export function getMyAlertsConfig() {
  const s = load();
  return {
    encendido: s.encendido,
    textos: { ...s.textos },
    apagadas: { ...s.apagadas },
    tipos: [...s.tipos],
    regaloGrande: s.regaloGrande,
  };
}

export function getMyAlertsState(host) {
  const s = load();
  const importada = s.paginas.length > 0 && fs.existsSync(getMyAlertsDir());
  return {
    importada,
    origen: s.origen,
    importadoEn: s.importadoEn,
    paginas: s.paginas,
    urls: s.paginas.map((p) => pageUrl(p, host)),
    sugerida: suggestedSource(),
    config: getMyAlertsConfig(),
  };
}

function pageUrl(page, host) {
  const port = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(String(host || ''))?.[1] || '3000';
  return `http://127.0.0.1:${port}/mis-alertas/${encodeURIComponent(page)}`;
}

const clampNumber = (key, value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  if (key === 'volumen') return Math.min(1, Math.max(0, n));
  if (key === 'asomarse') return Math.min(600, Math.max(0, Math.round(n)));
  return n;
};

// Regalo «grande» (pasa primero en la cola de la página): monedas en total.
const DEFAULT_BIG_GIFT = 100;
const MAX_BIG_GIFT = 1_000_000;
function clampBig(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(MAX_BIG_GIFT, Math.max(1, Math.round(n)));
}

// Cambios desde el panel. Solo se aceptan frases y números que ya existen.
export function updateMyAlertsConfig(partial = {}) {
  const s = load();
  const next = { ...s, textos: { ...s.textos }, apagadas: { ...s.apagadas } };
  if (typeof partial.encendido === 'boolean') next.encendido = partial.encendido;
  if (partial.regaloGrande != null) next.regaloGrande = clampBig(partial.regaloGrande) ?? s.regaloGrande;
  if (partial.textos && typeof partial.textos === 'object') {
    for (const [key, value] of Object.entries(partial.textos)) {
      if (!Object.prototype.hasOwnProperty.call(s.textos, key)) continue;
      if (typeof s.textos[key] === 'number') {
        const n = clampNumber(key, value);
        if (n !== null) next.textos[key] = n;
      } else if (typeof value === 'string') {
        next.textos[key] = value.replace(/[\r\n]+/g, ' ').slice(0, MAX_TEXT);
      }
    }
  }
  if (partial.apagadas && typeof partial.apagadas === 'object') {
    for (const [tipo, off] of Object.entries(partial.apagadas)) {
      if (s.tipos.includes(tipo)) next.apagadas[tipo] = !!off;
    }
  }
  save(next);
  emitConfig();
  return getMyAlertsConfig();
}

function emitConfig() {
  ioRef?.emit('misAlertasConfig', getMyAlertsConfig());
}

// ---- Importar ----

async function listFiles(src) {
  const files = [];
  let total = 0;
  async function walk(dir, rel) {
    for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue; // nunca seguir accesos directos
      const full = path.join(dir, entry.name);
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(full, r);
      } else if (entry.isFile()) {
        const { size } = await fs.promises.stat(full);
        files.push({ full, rel: r, size });
        total += size;
        if (files.length > MAX_FILES) throw new Error(`La carpeta tiene más de ${MAX_FILES} archivos. Elige solo la carpeta de tus alertas.`);
        if (total > MAX_TOTAL_BYTES) throw new Error('La carpeta pesa más de 500 MB. Elige solo la carpeta de tus alertas.');
      }
    }
  }
  await walk(src, '');
  return files;
}

async function renameWithRetry(from, to) {
  for (let i = 0; ; i++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (err) {
      // En Windows, un archivo abierto (un video sonando) puede frenar el cambio.
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
      await new Promise((r) => setTimeout(r, 250));
    }
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export async function importMyAlerts(folder) {
  const src = path.resolve(String(folder || '').trim().replace(/^"(.*)"$/, '$1'));
  if (!folder || !fs.existsSync(src) || !fs.statSync(src).isDirectory()) {
    throw new Error(`La carpeta no existe: ${src}`);
  }
  const files = await listFiles(src);
  const paginas = files.filter((f) => !f.rel.includes('/') && /\.html?$/i.test(f.rel)).map((f) => f.rel).sort();
  if (paginas.length === 0) throw new Error('En esa carpeta no hay ninguna página .html de alertas.');

  const dest = getMyAlertsDir();
  const staging = `${dest}.nueva-${process.pid}`;
  await fs.promises.rm(staging, { recursive: true, force: true });
  try {
    for (const f of files) {
      const to = path.join(staging, ...f.rel.split('/'));
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(f.full, to);
    }
    // La versión anterior queda como copia (se guardan las 3 últimas).
    if (fs.existsSync(dest)) {
      const copies = path.join(getDataDir(), 'copias', 'mis-alertas');
      await fs.promises.mkdir(copies, { recursive: true });
      await renameWithRetry(dest, path.join(copies, stamp()));
      const old = (await fs.promises.readdir(copies)).sort();
      for (const name of old.slice(0, Math.max(0, old.length - KEEP_COPIES))) {
        await fs.promises.rm(path.join(copies, name), { recursive: true, force: true });
      }
    }
    await renameWithRetry(staging, dest);
  } catch (err) {
    await fs.promises.rm(staging, { recursive: true, force: true }).catch(() => {});
    throw new Error(`No se pudieron copiar tus alertas: ${err.message}`);
  }

  const read = (name) => {
    try {
      return fs.readFileSync(path.join(dest, name), 'utf8');
    } catch {
      return '';
    }
  };
  const fromFile = parseTextos(read('textos.js'));
  const tipos = parseTipos(read('alertas.js'));
  const s = load();
  // Lo cambiado en el panel se respeta; lo nuevo del archivo se agrega.
  const textos = { ...fromFile };
  for (const [key, value] of Object.entries(s.textos)) {
    if (Object.prototype.hasOwnProperty.call(fromFile, key)) textos[key] = value;
  }
  save({
    ...s,
    origen: src,
    importadoEn: Date.now(),
    paginas,
    tipos: tipos.length ? tipos : s.tipos,
    textos,
  });
  emitConfig();
  return { archivos: files.length, paginas };
}

// ---- Lo que sirve el servidor ----

// textos.js armado con los ajustes del panel (misma forma que el original).
export function textosScript() {
  const cfg = getMyAlertsConfig();
  return [
    '// Generado por StreamSync con lo que elegiste en «Mis alertas».',
    '// Para cambiar frases o volumen, usa el panel de StreamSync (no este archivo).',
    `const TEXTOS = ${JSON.stringify(cfg.textos, null, 2)};`,
    `const STREAMSYNC_AJUSTES = ${JSON.stringify({ encendido: cfg.encendido, apagadas: cfg.apagadas, regaloGrande: cfg.regaloGrande })};`,
    '',
  ].join('\n');
}

// La página .html con el script de StreamSync después de alertas.js.
export function pageHtml(name) {
  if (!/^[^/\\]+\.html?$/i.test(name) || name.includes('..')) return null;
  const file = path.join(getMyAlertsDir(), name);
  if (!fs.existsSync(file)) return null;
  const html = fs.readFileSync(file, 'utf8');
  if (html.includes(BRIDGE_TAG)) return html;
  const tag = /<script\b[^>]*\bsrc=["']alertas\.js["'][^>]*>\s*<\/script>/i.exec(html);
  if (tag) return html.slice(0, tag.index + tag[0].length) + BRIDGE_TAG + html.slice(tag.index + tag[0].length);
  return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${BRIDGE_TAG}</body>`) : html + BRIDGE_TAG;
}

// Solo para pruebas.
export function _resetForTests() {
  settings = null;
}
