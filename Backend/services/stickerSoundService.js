// services/stickerSoundService.js
//
// Sonidos asignados a stickers del chat y a regalos. Cada audio vive aparte en
// <datos>/media/stickers/ y aquí solo se guarda su dirección (campo soundData,
// por ejemplo "/media/stickers/3fa9c0d1e2.mp3"). Los ajustes se leen una vez y
// quedan en memoria: buscar el sonido de un sticker no toca el disco.
import { createMediaJsonStore } from './mediaJsonStore.js';

const store = createMediaJsonStore({ fileName: 'stickerSounds.json', category: 'stickers' });

// Lee (o migra) los sonidos al arrancar, para que el primer sticker no espere.
export function preloadStickerSounds() {
  return store.all();
}

export function getStickerSounds() {
  return store.all();
}

export function setStickerSound(giftName, config) {
  return store.put(giftName, config);
}

// Actualiza solo algunos campos (volumen, enabled, cooldownSec, label) sin
// reenviar el audio. No crea el registro si no existe.
export function updateStickerSound(giftName, partial) {
  return store.merge(giftName, partial, { create: false });
}

export function deleteStickerSound(giftName) {
  return store.remove(giftName);
}

export function getStickerSoundForGift(giftName) {
  if (!giftName) return null;
  return store.get(giftName);
}
