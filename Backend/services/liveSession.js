// services/liveSession.js
//
// El LIVE en curso. TikTok le da a cada directo un número (roomId):
// - Si después de una caída volvemos al MISMO roomId, se sigue sumando
//   (estadísticas, top de regalos y metas del overlay).
// - Si es OTRO roomId, es otro directo: se empieza de cero.
// - El progreso se guarda cada 30 s en "sesion-actual.json", así que si la
//   app se cierra a mitad del LIVE, al abrirla sigue donde iba.
import { readJson, writeJson, addNotice } from '../config/storage.js';
import * as stats from './statsTracker.js';
import { getGoalProgress, setGoalProgress, resetGoalProgress } from './eventEngine.js';
import { startAlertSession } from './alertMediaService.js';

const FILE = 'sesion-actual.json';
const DEFAULT_TIMING = { saveEveryMs: 30_000 };
let timing = { ...DEFAULT_TIMING };

let current = null; // { roomId, username, startedAt, ended }
let saveTimer = null;
let savedVersion = -1;
let saveFailed = false;

// Otras partes que también deben recordarse durante el LIVE (por ejemplo,
// quién ya siguió, o el registro del LIVE). Cada una puede tener:
// export(), import(data), reset() y begin(info) / pause() / end().
const parts = new Map();

export function registerSessionPart(name, part) {
  parts.set(name, part);
}

// Solo para pruebas: guardar más seguido.
export function _setTimingForTests(overrides) {
  timing = { ...DEFAULT_TIMING, ...(overrides || {}) };
  if (saveTimer) startAutosave();
}

function callParts(method, ...args) {
  for (const [name, part] of parts) {
    try {
      part[method]?.(...args);
    } catch (err) {
      console.warn(`Error en "${name}" (${method}):`, err.message);
    }
  }
}

function sameLive(roomId, username) {
  if (!current) return false;
  if (roomId) return current.roomId === roomId;
  // Sin roomId (no debería pasar): mismo usuario y el LIVE no había terminado.
  return !current.roomId && current.username === username && !current.ended;
}

function readSaved() {
  const saved = readJson(FILE, null);
  return saved && typeof saved === 'object' ? saved : null;
}

function restore(saved) {
  stats.importState(saved.stats || {}, saved.username);
  setGoalProgress(saved.goals || {});
  for (const [name, part] of parts) {
    try {
      part.import?.(saved.parts?.[name]);
    } catch (err) {
      console.warn(`No se pudo recuperar "${name}" del LIVE:`, err.message);
    }
  }
}

function startFresh(username) {
  stats.startSession(username);
  resetGoalProgress();
  for (const part of parts.values()) part.reset?.();
}

// Al conectar. Devuelve { resumed: true } si es el mismo LIVE de antes.
export function beginLive({ roomId, username }) {
  const id = roomId == null || roomId === '' ? null : String(roomId);
  let resumed = false;

  if (sameLive(id, username)) {
    resumed = true;
    stats.resumeSession();
  } else {
    // ¿La app se cerró a mitad de este mismo LIVE?
    const saved = !current && id ? readSaved() : null;
    if (saved && String(saved.roomId) === id) {
      restore(saved);
      resumed = true;
      current = { roomId: id, username, startedAt: saved.startedAt || Date.now() };
      console.log(`♻️ Se recuperó el progreso del LIVE ${id} (${stats.getSessionSummary().totals.diamonds} monedas)`);
    } else {
      startFresh(username);
      current = { roomId: id, username, startedAt: Date.now() };
    }
  }

  current.ended = false;
  // "Una vez por persona" en las alertas: solo se reinicia si es otro LIVE.
  startAlertSession(id);
  callParts('begin', { roomId: id, username, resumed, startedAt: current.startedAt });
  saveLiveSession();
  startAutosave();
  return { resumed };
}

// Se cortó la conexión (o se desconectó a mano): guarda y espera.
export function pauseLive() {
  if (!current) return;
  stopAutosave();
  stats.endSession();
  callParts('pause');
  saveLiveSession();
}

// TikTok avisó que el LIVE terminó. Los números quedan a la vista hasta el
// siguiente LIVE.
export function endLive() {
  if (!current) return;
  current.ended = true;
  stopAutosave();
  stats.endSession();
  callParts('end');
  saveLiveSession();
}

export function getCurrentLive() {
  return current ? { ...current } : null;
}

// Guarda el progreso ahora. No lanza errores: si falla, avisa en pantalla
// una vez (no cada 30 s) y lo vuelve a intentar en el siguiente guardado.
export function saveLiveSession() {
  if (!current) return false;
  const exportedParts = {};
  for (const [name, part] of parts) {
    try {
      exportedParts[name] = part.export?.();
    } catch (err) {
      console.warn(`No se pudo guardar "${name}" del LIVE:`, err.message);
    }
  }
  const snapshot = {
    version: 1,
    roomId: current.roomId,
    username: current.username,
    startedAt: current.startedAt,
    ended: !!current.ended,
    savedAt: Date.now(),
    stats: stats.exportState(),
    goals: getGoalProgress(),
    parts: exportedParts,
  };
  try {
    writeJson(FILE, snapshot, { backup: false });
    savedVersion = stats.getVersion();
    saveFailed = false;
    return true;
  } catch (err) {
    if (!saveFailed) addNotice('error', `No se pudo guardar el progreso del LIVE: ${err.message}`);
    saveFailed = true;
    return false;
  }
}

function startAutosave() {
  stopAutosave();
  saveTimer = setInterval(() => {
    if (stats.getVersion() !== savedVersion) saveLiveSession();
  }, timing.saveEveryMs);
  saveTimer.unref?.();
}

function stopAutosave() {
  if (saveTimer) {
    clearInterval(saveTimer);
    saveTimer = null;
  }
}
