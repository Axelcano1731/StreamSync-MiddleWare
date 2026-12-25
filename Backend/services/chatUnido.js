// services/chatUnido.js
//
// Ajustes del «Chat unido» (TikTok y Twitch en una sola ventana del panel).
// Solo se guarda el nombre de tu canal de Twitch: el panel lee ese chat como
// invitado anónimo, sin tu cuenta y sin poder escribir.
import { readJson, writeJson } from '../config/storage.js';

const FILE = 'chat-unido.json';

function limpiar(canal) {
  return String(canal ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?twitch\.tv\//, '')
    .replace(/^#/, '')
    .replace(/\/.*$/, '');
}

export function getChatUnido() {
  const data = readJson(FILE, null);
  return { twitch: { canal: typeof data?.twitch?.canal === 'string' ? data.twitch.canal : '' } };
}

export function updateChatUnido({ canal } = {}) {
  const limpio = limpiar(canal);
  if (limpio && !/^[a-z0-9_]{3,25}$/.test(limpio)) {
    throw new Error('Escribe el nombre de tu canal de Twitch (de 3 a 25 letras, números o _), por ejemplo: axelgp.');
  }
  writeJson(FILE, { version: 1, twitch: { canal: limpio } });
  return { ok: true, twitch: { canal: limpio } };
}
