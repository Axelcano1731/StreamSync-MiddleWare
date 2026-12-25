// services/preparar.js
//
// «Preparar directo»: lo que hace falta para salir en vivo, en verde o rojo,
// con qué hacer si algo falla. Y el botón que abre Voicemeeter, Streamlabs y
// los programas que elijas (solo los que están cerrados).
//
// Cada revisión devuelve { estado, titulo, detalle, queHacer, ir }:
//   estado: 'ok' (verde), 'espera' (amarillo: funciona o falta poco) o 'mal' (rojo).
//   ir: pantalla del panel donde se arregla (conectar, misAlertas, stickers...).
// La voz la revisa el panel, que es donde suena.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { execFile, spawn } from 'child_process';
import { getDataDir } from '../config/paths.js';
import { readJson, writeJson, getSaveHealth, addNotice } from '../config/storage.js';
import { getConnectionStatus, getTikTokSettings } from '../controllers/tiktokController.js';
import { getStickerSounds } from './stickerSoundService.js';
import { isMediaUrl, mediaPathFromUrl } from './mediaStore.js';
import { getMyAlertsState } from './myAlerts.js';

const FILE = 'preparar.json';
const MAX_PROGRAMS = 12;

const ok = (titulo, detalle = null) => ({ estado: 'ok', titulo, detalle, queHacer: null, ir: null });
const espera = (titulo, queHacer = null, ir = null, detalle = null) => ({ estado: 'espera', titulo, detalle, queHacer, ir });
const mal = (titulo, queHacer, ir = null, detalle = null) => ({ estado: 'mal', titulo, detalle, queHacer, ir });

// ---------- TikTok ----------

function checkTikTok() {
  const status = getConnectionStatus() || { status: 'offline' };
  const settings = getTikTokSettings();
  const user = status.username || settings.username;
  if (!user) return mal('Falta tu usuario de TikTok', 'Escribe tu usuario en «Conectar» y toca Conectar.', 'conectar');
  const at = `@${user}`;
  const enSegundos = (ms) => (ms ? ` en ${Math.max(1, Math.round(ms / 1000))} s` : '');
  switch (status.status) {
    case 'online':
      return ok(`Conectado a tu LIVE (${at})`);
    case 'waiting':
      return espera(`Esperando tu LIVE (${at})`, 'Cuando empieces el LIVE en TikTok, StreamSync se conecta solo.');
    case 'connecting':
      return espera(`Conectando con tu LIVE (${at})…`);
    case 'reconnecting':
      return espera(
        'Se cortó la conexión: reconectando…',
        'No tienes que hacer nada. Si sigue así más de un minuto, revisa tu internet.',
      );
    case 'ended':
      return espera('Tu LIVE terminó', 'Cuando empieces otro, toca Conectar (o deja encendido «Conectar sola»).', 'conectar');
    case 'error':
      return mal(
        status.message || 'No se pudo conectar con TikTok',
        status.nextRetryMs ? `StreamSync lo vuelve a intentar solo${enSegundos(status.nextRetryMs)}.` : 'Toca Conectar para intentarlo otra vez.',
        'conectar',
      );
    default:
      return mal(`No está conectado (${at})`, 'Toca Conectar. Con «Conectar sola» encendido, se conecta al abrir StreamSync.', 'conectar');
  }
}

// ---------- Página de alertas abierta en Streamlabs ----------
// Las páginas se anotan al conectarse: la de «Mis alertas» se presenta sola
// (su script de StreamSync); la que se abre desde un archivo llega sin
// dirección («null» o http://absolute en Streamlabs/OBS); los overlays de
// StreamSync usan /overlay.

const pages = new Map(); // socket.id -> { tipo, nombre, desde }

const OVERLAY_NAMES = {
  'alerts-overlay.html': 'Alertas de StreamSync',
  'entrance-overlay.html': 'Entradas de Superfans',
};

function pageName(socket, fallback) {
  const ref = socket?.handshake?.headers?.referer;
  if (!ref) return fallback;
  try {
    const name = decodeURIComponent(new URL(ref).pathname.split('/').pop() || '');
    return name ? OVERLAY_NAMES[name] || name.slice(0, 80) : fallback;
  } catch {
    return fallback;
  }
}

export function noteAlertPage(socket, tipo, nombre) {
  if (!socket?.id) return;
  const known = pages.get(socket.id);
  const clean = typeof nombre === 'string' && nombre.trim() ? nombre.trim().slice(0, 80) : null;
  pages.set(socket.id, {
    tipo,
    nombre: clean || pageName(socket, tipo === 'overlay' ? 'Overlay' : 'Página de alertas'),
    desde: known?.desde ?? Date.now(),
  });
  if (!known) socket.once?.('disconnect', () => pages.delete(socket.id));
}

export function listAlertPages() {
  return [...pages.values()];
}

function checkPagina(host) {
  const mine = getMyAlertsState(host);
  const url = mine.urls?.[0] || null;
  const list = listAlertPages();
  const own = list.filter((p) => p.tipo === 'mis-alertas');
  const fromFile = list.filter((p) => p.tipo === 'archivo');
  if (own.length) {
    const names = [...new Set(own.map((p) => p.nombre))].join(', ');
    const detalle =
      own.length > 1
        ? `Está abierta ${own.length} veces. Si es en dos escenas del lienzo vertical está bien; revisa que no esté en el de Twitch (ahí no van las alertas de TikTok).`
        : null;
    return ok(`Abierta en Streamlabs: ${names}`, detalle);
  }
  if (fromFile.length) {
    return espera(
      'Abierta desde el archivo (como antes)',
      mine.importada
        ? `Funciona, pero sin el orden, «saltar» ni «pausar». En Streamlabs cambia la fuente a ${url} (está en «Mis alertas»).`
        : 'Funciona, pero sin el orden, «saltar» ni «pausar». Importa tu página en «Mis alertas» y usa su dirección en Streamlabs.',
      'misAlertas',
    );
  }
  if (!mine.importada) {
    return mal(
      'Tu página de alertas no está abierta',
      'Importa tu página en «Mis alertas» y pon su dirección en la fuente de Streamlabs.',
      'misAlertas',
    );
  }
  return mal(
    'Tu página de alertas no está abierta',
    `Abre Streamlabs. Si ya está abierto, revisa que la fuente de alertas tenga ${url} (está en «Mis alertas») y recárgala.`,
    'misAlertas',
  );
}

// ---------- Sonidos (archivos) ----------

function checkSonidos() {
  const all = Object.entries(getStickerSounds() || {});
  const active = all.filter(([, cfg]) => cfg && cfg.enabled !== false);
  if (!all.length) return espera('Aún no tienes sonidos de stickers', 'Ponles sonido en «Sonidos de stickers».', 'stickers');
  const missing = active.filter(([, cfg]) => {
    const url = cfg.soundData;
    if (!url) return true;
    if (!isMediaUrl(url)) return false; // otro formato antiguo: se reproduce tal cual
    const file = mediaPathFromUrl(url);
    return !file || !fs.existsSync(file);
  });
  if (missing.length) {
    const names = missing.map(([key, cfg]) => cfg.label || cfg.fileName || key);
    return mal(
      `Falta el archivo de ${missing.length} ${missing.length === 1 ? 'sonido' : 'sonidos'}`,
      'Vuelve a elegir su audio en «Sonidos de stickers».',
      'stickers',
      names.slice(0, 8).join(', ') + (names.length > 8 ? '…' : ''),
    );
  }
  const off = all.length - active.length;
  const sample = active.find(([, cfg]) => cfg.soundData);
  return {
    ...ok(`${active.length} sonidos listos`, off ? `${off} apagados a propósito.` : null),
    // Para «Probar un sonido» (suena en el panel, por el audio de Windows).
    prueba: sample ? { nombre: sample[1].label || sample[0], url: sample[1].soundData, volumen: Number(sample[1].volume) || 0.8 } : null,
  };
}

// ---------- Guardado ----------
// Una escritura de prueba (cada 30 s como mucho) y el espacio libre. Si un
// guardado de verdad falló y no hubo otro bueno después, también es rojo.

const PROBE_EVERY_MS = 30_000;
const LOW_DISK = 300 * 1024 * 1024;
const SOME_DISK = 1024 * 1024 * 1024;
let probeCache = null;
let freeSpaceOverride = null;

function probeDisk() {
  if (probeCache && Date.now() - probeCache.at < PROBE_EVERY_MS) return probeCache;
  const dir = getDataDir();
  const result = { at: Date.now(), error: null, free: null };
  const file = path.join(dir, `.prueba-guardado-${process.pid}.tmp`);
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, String(Date.now()));
    fs.rmSync(file, { force: true });
  } catch (err) {
    result.error = err.code === 'ENOSPC' ? 'el disco está lleno' : err.code === 'EPERM' || err.code === 'EACCES' ? 'Windows no deja escribir en la carpeta de datos' : err.message;
  }
  try {
    if (freeSpaceOverride != null) result.free = freeSpaceOverride;
    else if (fs.statfsSync) {
      const s = fs.statfsSync(dir);
      result.free = Number(s.bavail) * Number(s.bsize);
    }
  } catch {
    /* sin dato de espacio: no se avisa */
  }
  probeCache = result;
  return result;
}

const human = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1).replace('.', ',')} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

function checkGuardado() {
  const probe = probeDisk();
  const dir = getDataDir();
  if (probe.error) {
    return mal('No se puede guardar', `Revisa la carpeta de datos (${dir}). Si el disco está lleno, libera espacio.`, null, `No se puede guardar: ${probe.error}.`);
  }
  if (probe.free != null && probe.free < LOW_DISK) {
    return mal('Queda poco espacio en el disco', 'Libera espacio: con el disco lleno no se guardan tus LIVE ni tus ajustes.', null, `Libres: ${human(probe.free)}.`);
  }
  const health = getSaveHealth();
  if (health.error && health.error.n > health.okN) {
    return mal('Un guardado falló', 'Si un programa (antivirus, OneDrive) está usando la carpeta de datos, ciérralo y vuelve a guardar.', null, `No se pudo guardar: ${health.error.message}`);
  }
  if (probe.free != null && probe.free < SOME_DISK) {
    return espera('Se guarda bien, pero queda poco espacio', 'Libera espacio antes de un LIVE largo.', null, `Libres: ${human(probe.free)}.`);
  }
  return ok('Se guarda bien', probe.free != null ? `Libres en el disco: ${human(probe.free)}.` : null);
}

// ---------- Programas ----------

const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
const PF = process.env.ProgramFiles || 'C:\\Program Files';
const LOCAL = process.env.LOCALAPPDATA || '';

let KNOWN = [
  {
    id: 'voicemeeter',
    nombre: 'Voicemeeter',
    candidatos: ['voicemeeter8x64.exe', 'voicemeeter8.exe', 'voicemeeterpro.exe', 'voicemeeterpro_x64.exe', 'voicemeeter.exe', 'voicemeeter_x64.exe'].flatMap(
      (exe) => [path.join(PF86, 'VB', 'Voicemeeter', exe), path.join(PF, 'VB', 'Voicemeeter', exe)],
    ),
    proceso: /^voicemeeter(8x64|8|pro_x64|pro|_x64)?\.exe$/i,
    abrir: true,
  },
  {
    id: 'streamlabs',
    nombre: 'Streamlabs',
    candidatos: [path.join(PF, 'Streamlabs OBS', 'Streamlabs OBS.exe'), LOCAL && path.join(LOCAL, 'Programs', 'streamlabs-obs', 'Streamlabs OBS.exe')].filter(Boolean),
    proceso: /^streamlabs obs\.exe$/i,
    abrir: true,
  },
  {
    id: 'tiktok-live-studio',
    nombre: 'TikTok LIVE Studio',
    candidatos: [path.join(PF, 'TikTok LIVE Studio', 'TikTok LIVE Studio Launcher.exe')],
    proceso: /^tiktok live studio/i,
    abrir: false,
  },
];

let programs = null; // { version, programas: [...], quitados: [...] }

function loadPrograms() {
  if (programs) return programs;
  const raw = readJson(FILE, {});
  const list = Array.isArray(raw.programas)
    ? raw.programas.filter((p) => p && typeof p.ruta === 'string' && typeof p.id === 'string').slice(0, MAX_PROGRAMS)
    : [];
  const removed = Array.isArray(raw.quitados) ? raw.quitados.filter((x) => typeof x === 'string') : [];
  const next = { version: 1, programas: list, quitados: removed };
  // Programas conocidos recién instalados (o la primera vez): se agregan solos.
  let changed = !Array.isArray(raw.programas);
  for (const known of KNOWN) {
    if (removed.includes(known.id) || list.some((p) => p.id === known.id)) continue;
    const found = known.candidatos.find((c) => fs.existsSync(c));
    if (!found) continue;
    list.push({ id: known.id, nombre: known.nombre, ruta: found, abrir: known.abrir });
    changed = true;
  }
  // Voicemeeter primero (Streamlabs necesita encontrar sus salidas de audio).
  list.sort((a, b) => (a.id === 'voicemeeter' ? -1 : b.id === 'voicemeeter' ? 1 : 0));
  programs = next;
  if (changed) {
    try {
      writeJson(FILE, next, { backup: false });
    } catch (err) {
      addNotice('warn', `No se pudo guardar la lista de programas: ${err.message}`, { id: 'preparar-guardar' });
    }
  }
  return programs;
}

function saveProgramsFile(next) {
  writeJson(FILE, next);
  programs = next;
}

function processMatcher(p) {
  const known = KNOWN.find((k) => k.id === p.id);
  if (known) return (name) => known.proceso.test(name);
  const exe = String(p.proceso || path.basename(p.ruta)).toLowerCase();
  return (name) => name === exe;
}

// Programas abiertos ahora (nombres .exe en minúsculas). Se pregunta a
// Windows como mucho cada 15 s (la pantalla puede quedar abierta todo el LIVE).
let processLister = defaultProcessLister;
let runningCache = null;
function defaultProcessLister() {
  if (process.platform !== 'win32') return Promise.resolve(new Set());
  return new Promise((resolve) => {
    execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
      if (err) return resolve(null);
      const names = new Set();
      for (const line of String(out).split(/\r?\n/)) {
        const m = /^"([^"]+)"/.exec(line);
        if (m) names.add(m[1].toLowerCase());
      }
      resolve(names);
    });
  });
}
async function runningNow(fresh = false) {
  if (!fresh && runningCache && Date.now() - runningCache.at < 15_000) return runningCache.names;
  const names = await processLister();
  runningCache = { at: Date.now(), names };
  return names;
}

function publicPrograms(running) {
  return loadPrograms().programas.map((p) => {
    const matches = processMatcher(p);
    return {
      id: p.id,
      nombre: p.nombre,
      ruta: p.ruta,
      abrir: p.abrir !== false,
      encontrado: fs.existsSync(p.ruta),
      // null: no se pudo saber (Windows no respondió).
      abierto: running ? [...running].some((name) => matches(name.toLowerCase())) : null,
    };
  });
}

// Los programas que se abren no deben heredar los ajustes internos de
// Electron (Streamlabs también es Electron: con ELECTRON_RUN_AS_NODE no abre).
export function cleanEnv(env) {
  const out = {};
  for (const [k, v] of Object.entries(env || {})) {
    if (/^ELECTRON_/i.test(k) || k.toUpperCase() === 'NODE_OPTIONS') continue;
    out[k] = v;
  }
  return out;
}

function explainSpawn(err) {
  switch (err?.code) {
    case 'ENOENT':
      return 'no encontré el programa.';
    case 'EACCES':
    case 'EPERM':
      return 'Windows no dio permiso para abrirlo.';
    case 'UNKNOWN':
    case 'EFTYPE':
      return 'ese archivo no es un programa que se pueda abrir.';
    default:
      return err?.message || 'error desconocido.';
  }
}

function spawnDetached(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, detached: true, stdio: 'ignore', env: cleanEnv(process.env) });
    } catch (err) {
      reject(err);
      return;
    }
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

async function realLaunch(ruta, nombre = path.basename(ruta)) {
  try {
    // Accesos directos (.lnk): los abre Windows, como con doble clic.
    if (/\.lnk$/i.test(ruta)) return await spawnDetached('explorer.exe', [ruta]);
    try {
      return await spawnDetached(ruta, [], path.dirname(ruta));
    } catch (err) {
      // Pide administrador: que lo abra Windows (muestra su aviso de permiso).
      if (err.code === 'EACCES' || err.code === 'EPERM') return await spawnDetached('explorer.exe', [ruta]);
      throw err;
    }
  } catch (err) {
    throw new Error(`No se pudo abrir ${nombre}: ${explainSpawn(err)}`);
  }
}

let launcher = realLaunch;
let waitAfterVoicemeeter = 3000;

export async function openPrograms() {
  const running = await runningNow(true);
  const resultados = [];
  for (const p of loadPrograms().programas) {
    if (p.abrir === false) continue;
    const matches = processMatcher(p);
    if (running && [...running].some((n) => matches(n))) {
      resultados.push({ id: p.id, nombre: p.nombre, estado: 'ya-abierto' });
      continue;
    }
    if (!fs.existsSync(p.ruta)) {
      const mensaje = `No encontré ${p.nombre} en ${p.ruta}. Elígelo otra vez en «Preparar directo».`;
      addNotice('error', mensaje, { id: `programa-${p.id}` });
      resultados.push({ id: p.id, nombre: p.nombre, estado: 'falta', mensaje });
      continue;
    }
    try {
      await launcher(p.ruta, p.nombre);
      resultados.push({ id: p.id, nombre: p.nombre, estado: 'abierto' });
      if (p.id === 'voicemeeter' && waitAfterVoicemeeter > 0) {
        await new Promise((r) => setTimeout(r, waitAfterVoicemeeter));
      }
    } catch (err) {
      const mensaje = /^No se pudo abrir/.test(err.message) ? err.message : `No se pudo abrir ${p.nombre}: ${explainSpawn(err)}`;
      addNotice('error', mensaje, { id: `programa-${p.id}` });
      resultados.push({ id: p.id, nombre: p.nombre, estado: 'error', mensaje });
    }
  }
  runningCache = null;
  return { ok: true, resultados };
}

// Cambios desde el panel: agregar { ruta, destino? }, quitar id, abrir { id: bool }.
export function updatePrograms(partial = {}) {
  const current = loadPrograms();
  const next = { ...current, programas: current.programas.map((p) => ({ ...p })), quitados: [...current.quitados] };

  if (partial.agregar) {
    const ruta = String(partial.agregar.ruta || '').trim();
    if (!ruta || !path.isAbsolute(ruta)) throw new Error('Elige el programa con el botón «Agregar programa».');
    if (!/\.(exe|lnk)$/i.test(ruta)) throw new Error('Solo se pueden agregar programas (.exe) o accesos directos (.lnk).');
    let stat = null;
    try {
      stat = fs.statSync(ruta);
    } catch {
      /* no existe */
    }
    if (!stat || !stat.isFile()) throw new Error(`No encontré ${ruta}.`);
    if (next.programas.some((p) => p.ruta.toLowerCase() === ruta.toLowerCase())) throw new Error('Ese programa ya está en la lista.');
    if (next.programas.length >= MAX_PROGRAMS) throw new Error(`Puedes tener hasta ${MAX_PROGRAMS} programas.`);
    const destino = typeof partial.agregar.destino === 'string' ? partial.agregar.destino : null;
    next.programas.push({
      id: `p-${crypto.randomBytes(4).toString('hex')}`,
      nombre: path.basename(ruta).replace(/\.(exe|lnk)$/i, '').slice(0, 60),
      ruta,
      proceso: path.basename(destino && /\.exe$/i.test(destino) ? destino : ruta).toLowerCase(),
      abrir: true,
    });
  }
  if (typeof partial.quitar === 'string') {
    next.programas = next.programas.filter((p) => p.id !== partial.quitar);
    if (KNOWN.some((k) => k.id === partial.quitar) && !next.quitados.includes(partial.quitar)) next.quitados.push(partial.quitar);
  }
  if (partial.abrir && typeof partial.abrir === 'object') {
    for (const p of next.programas) {
      if (typeof partial.abrir[p.id] === 'boolean') p.abrir = partial.abrir[p.id];
    }
  }
  saveProgramsFile(next);
  return { ok: true, programas: publicPrograms(runningCache?.names ?? null) };
}

// ---------- Todo junto ----------

export async function getPreparar(host) {
  const running = await runningNow();
  const mine = getMyAlertsState(host);
  return {
    ok: true,
    revisado: Date.now(),
    checks: {
      tiktok: checkTikTok(),
      pagina: checkPagina(host),
      sonidos: checkSonidos(),
      guardado: checkGuardado(),
    },
    paginas: listAlertPages(),
    direccion: mine.urls?.[0] || null,
    programas: publicPrograms(running),
  };
}

// ---------- Para las pruebas ----------
export function _setKnownProgramsForTests(list) {
  KNOWN = list;
  programs = null;
}
export function _setProcessListerForTests(fn) {
  processLister = fn || defaultProcessLister;
  runningCache = null;
}
export function _setLauncherForTests(fn) {
  launcher = fn || realLaunch;
}
export function _setWaitAfterVoicemeeterForTests(ms) {
  waitAfterVoicemeeter = ms;
}
export function _setFreeSpaceForTests(bytes) {
  freeSpaceOverride = bytes;
}
export function _forgetCacheForTests() {
  probeCache = null;
  runningCache = null;
}
export function _realLaunchForTests(ruta) {
  return realLaunch(ruta);
}
