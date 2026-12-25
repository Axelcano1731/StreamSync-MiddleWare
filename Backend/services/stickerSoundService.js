// services/stickerSoundService.js
import fs from 'fs';
import { dataFile } from '../config/paths.js';

const soundsFile = () => dataFile('stickerSounds.json');

function load() {
  try {
    if (!fs.existsSync(soundsFile())) return {};
    return JSON.parse(fs.readFileSync(soundsFile(), 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  fs.writeFileSync(soundsFile(), JSON.stringify(data, null, 2));
}

export function getStickerSounds() {
  return load();
}

export function setStickerSound(giftName, config) {
  const sounds = load();
  sounds[giftName] = config;
  save(sounds);
  return sounds;
}

// Actualiza solo algunos campos (volumen, enabled, cooldownSec, label) sin
// reenviar el audio. No crea el registro si no existe.
export function updateStickerSound(giftName, partial) {
  const sounds = load();
  if (!sounds[giftName]) return sounds;
  sounds[giftName] = { ...sounds[giftName], ...partial };
  save(sounds);
  return sounds;
}

export function deleteStickerSound(giftName) {
  const sounds = load();
  delete sounds[giftName];
  save(sounds);
  return sounds;
}

export function getStickerSoundForGift(giftName) {
  if (!giftName) return null;
  const sounds = load();
  return sounds[giftName] || null;
}
