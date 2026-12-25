// services/remoteButtons.js
//
// Botones para el celular o el Stream Deck: direcciones de este equipo, con
// clave, que hacen una cosa al abrirlas:
//   /control/callar-voz       calla la voz ahora y borra lo que faltaba leer
//   /control/saltar-alerta    quita la alerta que se está viendo
//   /control/pausar-alertas   pausa o sigue (con &estado=pausar|seguir, fijo)
//   /control/sonido&nombre=…  toca un sonido de «Sticker Sounds»
//   /control/momento          marca un momento del LIVE (&nota=… opcional)
//
// La clave se guarda en <datos>/botones.json y no cambia al reiniciar. Solo
// el panel (con su propia clave) la puede ver o cambiar. Nunca se escribe en
// los mensajes del programa.
import crypto from 'crypto';
import { readJson, writeJson, addNotice } from '../config/storage.js';
import { getStickerSounds } from './stickerSoundService.js';
import { recordMoment } from './liveRecorder.js';

const FILE = 'botones.json';

let ioRef = null;
let clave = null;
let paused = false;

export const ACTIONS = [
  { id: 'callar-voz', nombre: 'Callar la voz', ayuda: 'Calla la voz ahora y borra lo que faltaba leer.' },
  { id: 'saltar-alerta', nombre: 'Saltar alerta', ayuda: 'Quita la alerta que se está viendo y sigue con la próxima.' },
  { id: 'pausar-alertas', nombre: 'Pausar / seguir alertas', ayuda: 'Cada toque pausa o sigue. Las que lleguen esperan.' },
  { id: 'sonido', nombre: 'Tocar un sonido', ayuda: 'Hay una dirección por cada sonido (abajo).' },
  { id: 'momento', nombre: 'Marcar momento', ayuda: 'Anota la hora y el minuto del LIVE en tu carpeta de LIVE.' },
];

export function initRemoteButtons(io) {
  ioRef = io;
}

// ---- Clave ----

const newKey = () => crypto.randomBytes(24).toString('base64url');

export function getButtonsKey() {
  if (clave) return clave;
  const data = readJson(FILE, {});
  if (typeof data?.clave === 'string' && data.clave.length >= 20) {
    clave = data.clave;
  } else {
    clave = newKey();
    writeJson(FILE, { ...(data && typeof data === 'object' ? data : {}), clave }, { backup: false });
  }
  return clave;
}

export function changeButtonsKey() {
  const next = newKey();
  const data = readJson(FILE, {});
  writeJson(FILE, { ...(data && typeof data === 'object' ? data : {}), clave: next }, { backup: false });
  clave = next;
  return clave;
}

export function isButtonsKey(value) {
  if (typeof value !== 'string' || !value) return false;
  const a = Buffer.from(value);
  const b = Buffer.from(getButtonsKey());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---- Sonidos ----

const norm = (s) =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.(mp3|wav|ogg|m4a|aac|flac|weba|webm)$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

// Nombre corto de cada sonido para su dirección: el regalo, o el nombre del
// archivo; si se repite, la clave del sticker.
export function soundButtons() {
  const entries = Object.entries(getStickerSounds() || {});
  const preferred = entries.map(([key, cfg]) => {
    const base = cfg?.type === 'gift' ? key : String(cfg?.fileName || '').replace(/\.[a-z0-9]{2,5}$/i, '') || cfg?.label || key;
    return { key, nombre: base, cfg };
  });
  const counts = new Map();
  for (const p of preferred) counts.set(norm(p.nombre), (counts.get(norm(p.nombre)) || 0) + 1);
  return preferred.map((p) => ({
    key: p.key,
    nombre: counts.get(norm(p.nombre)) > 1 ? p.key : p.nombre,
    etiqueta: p.cfg?.label || p.cfg?.fileName || p.key,
  }));
}

function findSound(nombre) {
  const wanted = norm(nombre);
  if (!wanted) return null;
  const all = getStickerSounds() || {};
  const candidates = (key, cfg) => [key, cfg?.label, cfg?.fileName].map(norm).filter(Boolean);
  const buttons = soundButtons();
  const byButton = buttons.find((b) => norm(b.nombre) === wanted);
  if (byButton) return [byButton.key, all[byButton.key]];
  const exact = Object.entries(all).filter(([key, cfg]) => candidates(key, cfg).includes(wanted));
  if (exact.length === 1) return exact[0];
  const partial = Object.entries(all).filter(([key, cfg]) => candidates(key, cfg).some((c) => c.includes(wanted)));
  return partial.length === 1 ? partial[0] : null;
}

// ---- Acciones ----

function emitAll(event, data) {
  ioRef?.emit(event, data);
  ioRef?.of('/overlay').emit(event, data);
}

export function getAlertControlState() {
  return { accion: 'estado', pausadas: paused };
}

// Hace la acción. Devuelve { status, text } (lo que ve quien llamó).
export function runAction(accion, query = {}) {
  switch (accion) {
    case 'callar-voz':
      ioRef?.emit('controlVoz', { accion: 'callar' });
      addNotice('info', '🤫 Voz callada (botón).', { id: 'boton-voz' });
      return { status: 200, text: 'Listo: la voz se calló.' };

    case 'saltar-alerta':
      emitAll('alertControl', { accion: 'saltar', pausadas: paused });
      addNotice('info', '⏭ Alerta saltada (botón).', { id: 'boton-saltar' });
      return { status: 200, text: 'Listo: alerta saltada.' };

    case 'pausar-alertas': {
      const estado = norm(query.estado);
      if (['pausar', 'pausa', 'si', 'on', '1'].includes(estado)) paused = true;
      else if (['seguir', 'sigue', 'reanudar', 'no', 'off', '0'].includes(estado)) paused = false;
      else paused = !paused;
      emitAll('alertControl', { accion: paused ? 'pausar' : 'seguir', pausadas: paused });
      if (paused) addNotice('warn', '⏸ Alertas en pausa (botón). Las que lleguen esperan.', { id: 'boton-pausa' });
      else addNotice('info', '▶ Alertas otra vez activas.', { id: 'boton-pausa' });
      return { status: 200, text: paused ? 'Listo: alertas en pausa.' : 'Listo: las alertas siguen.' };
    }

    case 'sonido': {
      const found = findSound(query.nombre);
      if (!found) {
        return { status: 404, text: `No encontré el sonido «${String(query.nombre ?? '').slice(0, 80)}». Copia la dirección desde StreamSync → Botones.` };
      }
      const [key, cfg] = found;
      if (!cfg?.soundData) return { status: 404, text: 'Ese sonido no tiene audio.' };
      ioRef?.emit('stickerSound', {
        giftName: key,
        soundData: cfg.soundData,
        soundUrl: cfg.soundData,
        volume: cfg.volume,
        cooldownSec: cfg.cooldownSec ?? null,
        uniqueId: null,
        profilePic: null,
        // Lo pidió la persona: el panel lo toca aunque esté en espera (cooldown).
        manual: true,
      });
      return { status: 200, text: `Listo: sonó «${cfg.label || cfg.fileName || key}».` };
    }

    case 'momento': {
      const { minuto, enLive } = recordMoment(String(query.nota ?? '').slice(0, 200));
      const text = enLive
        ? `Listo: momento marcado (minuto ${minuto} del LIVE).`
        : 'Listo: momento marcado. No hay LIVE de TikTok conectado: quedó en momentos-sin-live.csv.';
      addNotice('info', `📍 ${text.replace(/^Listo: /, '')}`, { id: 'boton-momento' });
      return { status: 200, text };
    }

    default:
      return { status: 404, text: `Esa acción no existe. Usa una de estas: ${ACTIONS.map((a) => a.id).join(', ')}.` };
  }
}

// Lo que ve el panel: la clave y las direcciones listas para copiar.
export function buttonsInfo(host) {
  const port = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(String(host || ''))?.[1] || '3000';
  const base = `http://127.0.0.1:${port}/control`;
  const k = encodeURIComponent(getButtonsKey());
  return {
    clave: getButtonsKey(),
    acciones: ACTIONS.map((a) => ({ ...a, url: a.id === 'sonido' ? null : `${base}/${a.id}?clave=${k}` })),
    sonidos: soundButtons().map((s) => ({ ...s, url: `${base}/sonido?clave=${k}&nombre=${encodeURIComponent(s.nombre)}` })),
    pausadas: paused,
  };
}

// Solo para pruebas.
export function _resetForTests() {
  clave = null;
  paused = false;
}
