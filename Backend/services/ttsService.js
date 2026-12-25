// services/ttsService.js
//
// TTS neuronal usando el motor "Read Aloud" de Microsoft Edge (mismas voces que
// Azure Neural TTS) a través del paquete msedge-tts. Es gratis y no requiere API
// key, pero necesita conexión a internet. Sustituye a las voces robóticas de la
// Web Speech API (SAPI) que expone Electron en Windows.
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const DEFAULT_VOICE = 'es-MX-DaliaNeural';

let voicesCache = null;

// Limpia el nombre comercial: "Microsoft Dalia Online (Natural) - Spanish (Mexico)"
// -> "Dalia".
function friendlyName(voice) {
  const raw = voice.FriendlyName || voice.ShortName || '';
  const match = raw.match(/Microsoft\s+(.+?)\s+Online/i);
  if (match) return match[1];
  return raw.replace(/^Microsoft\s+/i, '');
}

export async function listVoices() {
  if (voicesCache) return voicesCache;

  const tts = new MsEdgeTTS();
  const raw = await tts.getVoices();

  voicesCache = raw
    .map((v) => ({
      shortName: v.ShortName,
      name: friendlyName(v),
      locale: v.Locale,
      gender: (v.Gender || '').toLowerCase(), // "female" | "male"
    }))
    .sort((a, b) => {
      // Español primero (es el idioma de uso), luego por locale y nombre.
      const aEs = a.locale.startsWith('es') ? 0 : 1;
      const bEs = b.locale.startsWith('es') ? 0 : 1;
      if (aEs !== bEs) return aEs - bEs;
      if (a.locale !== b.locale) return a.locale.localeCompare(b.locale);
      return a.name.localeCompare(b.name);
    });

  return voicesCache;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// El tono (pitch) de la Web Speech API es un multiplicador (1 = normal). SSML
// espera un porcentaje relativo, así que lo convertimos: 1.2 -> "+20%".
function pitchToPercent(pitch) {
  const p = Number(pitch);
  if (!Number.isFinite(p) || p === 1) return '+0%';
  const clamped = Math.min(2, Math.max(0.5, p));
  const pct = Math.round((clamped - 1) * 100);
  return `${pct >= 0 ? '+' : ''}${pct}%`;
}

/**
 * Sintetiza texto a audio MP3.
 * @param {string} text
 * @param {{voice?: string, rate?: number, pitch?: number}} opts
 *   rate/pitch son multiplicadores estilo Web Speech (1 = normal).
 * @returns {Promise<Buffer>} audio MP3
 */
export async function synthesize(text, { voice, rate = 1, pitch = 1 } = {}) {
  const clean = escapeXml(String(text || '').trim());
  if (!clean) throw new Error('Texto vacío');
  const voiceName = voice || DEFAULT_VOICE;

  // rate como número relativo (1 = normal) lo acepta msedge-tts directamente.
  const safeRate = Math.min(2, Math.max(0.5, Number(rate) || 1));
  const options = { rate: safeRate, pitch: pitchToPercent(pitch) };

  try {
    return await speakWith(await getClient(voiceName), clean, options);
  } catch {
    // La conexión guardada se cayó (Microsoft cierra las que llevan rato
    // quietas, o se cortó internet): se abre otra y se intenta una vez más.
    dropClient(voiceName);
    return speakWith(await getClient(voiceName), clean, options);
  }
}

function speakWith(tts, text, options) {
  const { audioStream } = tts.toStream(text, options);
  const chunks = [];
  return new Promise((resolve, reject) => {
    audioStream.on('data', (d) => chunks.push(d));
    audioStream.on('end', () => resolve(Buffer.concat(chunks)));
    audioStream.on('close', () => resolve(Buffer.concat(chunks)));
    audioStream.on('error', reject);
  }).then((audio) => {
    if (!audio.length) throw new Error('Audio vacío');
    return audio;
  });
}

// ---------- una conexión por voz, reutilizada ----------
// Antes se abría una conexión nueva con Microsoft por cada frase (~0,8 s de
// espera cada vez). Ahora se deja abierta y se reutiliza; si lleva 5 minutos
// sin usarse se cierra.
const FORMAT = OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3;
const IDLE_MS = 5 * 60_000;
const clients = new Map(); // voz -> { tts, ready, lastUsed }
let idleTimer = null;

async function getClient(voiceName) {
  let entry = clients.get(voiceName);
  if (!entry) {
    entry = { tts: new MsEdgeTTS(), ready: Promise.resolve(), lastUsed: 0 };
    clients.set(voiceName, entry);
  }
  entry.lastUsed = Date.now();
  // De a una: si ya está abierta y con la misma voz, no hace nada.
  entry.ready = entry.ready.catch(() => {}).then(() => entry.tts.setMetadata(voiceName, FORMAT));
  await entry.ready;
  scheduleIdleClose();
  return entry.tts;
}

function dropClient(voiceName) {
  const entry = clients.get(voiceName);
  if (!entry) return;
  clients.delete(voiceName);
  try {
    entry.tts.close();
  } catch {
    /* ya estaba cerrada */
  }
}

function scheduleIdleClose() {
  if (idleTimer) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    const now = Date.now();
    for (const [name, entry] of clients) {
      if (now - entry.lastUsed >= IDLE_MS) dropClient(name);
    }
    if (clients.size) scheduleIdleClose();
  }, IDLE_MS);
  idleTimer.unref?.();
}

// Al cerrar la app.
export function closeVoiceConnections() {
  for (const name of [...clients.keys()]) dropClient(name);
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
}
