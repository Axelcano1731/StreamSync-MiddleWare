// services/stickerLibrary.js
//
// Biblioteca de stickers: guarda cada sticker que llega en un LIVE, para
// ponerle sonido después, aunque no esté en vivo.
//
// - Se guarda en <datos>/stickerLibrary.json: { version, stickers: { [clave]: … } }.
//   La clave es la misma que usan los sonidos (el emoteId del sticker).
// - La imagen se baja UNA vez a <datos>/media/stickers-lib/, porque las
//   direcciones de TikTok caducan. Si no se puede bajar, queda la dirección de
//   TikTok y se reintenta la próxima vez que llegue (como mucho cada 10 min).
// - Un sticker nuevo sin sonido avisa en pantalla. Los avisos se juntan en uno
//   solo («Tienes 3 stickers nuevos sin sonido») y quedan marcados como
//   «nuevos» hasta que se abre la lista en el panel.
// - Nada de esto puede frenar el LIVE: todo pasa en memoria, el disco se
//   escribe unos segundos después y las imágenes se bajan aparte.
import { EventEmitter } from 'events';
import fs from 'fs';
import { readJson, writeJson, addNotice } from '../config/storage.js';
import { saveBuffer, imageTypeOf, isMediaUrl, mediaPathFromUrl, collectMediaUrls } from './mediaStore.js';
import { getStickerSoundForGift, getStickerSounds } from './stickerSoundService.js';

const FILE = 'stickerLibrary.json';
const CATEGORY = 'stickers-lib';
const DEFAULT_LIMIT = 2000; // stickers guardados como mucho
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 10_000;
const RETRY_AFTER_MS = 10 * 60 * 1000;
const MAX_DOWNLOADS_AT_ONCE = 2;
const SAVE_SOON_MS = 2_000; // sticker nuevo o lista vista
const SAVE_LATER_MS = 60_000; // solo cambió la cuenta de un sticker conocido
const NOTICE_ID = 'stickers-nuevos';

let cache = null; // { [clave]: entrada }
let limit = DEFAULT_LIMIT;
let dirty = false;
let saveTimer = null;
let saveAt = 0;
let saveErrorShown = false;
const emitter = new EventEmitter();

let download = defaultDownload;
const queue = [];
const pending = new Set(); // claves en cola o bajando
const lastTry = new Map(); // clave -> último intento fallido
let active = 0;
let idleWaiters = [];

// ---- Guardado ----

function normalize(key, e) {
  return {
    key,
    localImage: isMediaUrl(e.localImage) ? e.localImage : null,
    remoteImage: typeof e.remoteImage === 'string' ? e.remoteImage : null,
    firstSeen: Number(e.firstSeen) || Date.now(),
    lastSeen: Number(e.lastSeen) || Number(e.firstSeen) || Date.now(),
    count: Math.max(0, Number(e.count) || 0),
    nuevo: e.nuevo === true,
  };
}

function load() {
  if (cache) return cache;
  // Si el archivo está dañado, readJson recupera la última copia buena y avisa.
  const data = readJson(FILE, {});
  const stickers = data && typeof data.stickers === 'object' && !Array.isArray(data.stickers) ? data.stickers : {};
  cache = {};
  for (const [key, entry] of Object.entries(stickers)) {
    if (entry && typeof entry === 'object') cache[key] = normalize(key, entry);
  }
  return cache;
}

function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (!dirty || !cache) return;
  try {
    writeJson(FILE, { version: 1, stickers: cache });
    dirty = false;
    saveErrorShown = false;
  } catch (err) {
    // Se avisa una vez y se vuelve a intentar más tarde.
    if (!saveErrorShown) {
      saveErrorShown = true;
      addNotice('error', `No se pudo guardar la biblioteca de stickers: ${err?.message || err}`);
    }
    scheduleSave(SAVE_LATER_MS);
  }
}

function scheduleSave(delay) {
  dirty = true;
  const at = Date.now() + delay;
  if (saveTimer && saveAt <= at) return;
  clearTimeout(saveTimer);
  saveAt = at;
  saveTimer = setTimeout(saveNow, delay);
  saveTimer.unref?.(); // no deja la app abierta al cerrar
}

// ---- Avisos y cambios para el panel ----

function changed() {
  emitter.emit('change', { nuevosSinSonido: countNewWithoutSound() });
}

function announceNew() {
  const n = countNewWithoutSound();
  if (n <= 0) return;
  const message =
    n === 1
      ? '🎟️ Llegó un sticker nuevo sin sonido. Ponle uno en «🔊 Sticker Sounds».'
      : `🎟️ Tienes ${n} stickers nuevos sin sonido. Ponles uno en «🔊 Sticker Sounds».`;
  addNotice('info', message, { id: NOTICE_ID });
}

// ---- Imágenes ----

// Baja la imagen (solo https, como mucho 2 MB y 10 segundos).
async function defaultDownload(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('solo se bajan imágenes con https');
  const res = await fetch(u, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`respuesta ${res.status}`);
  if (Number(res.headers.get('content-length') || 0) > MAX_IMAGE_BYTES) throw new Error('la imagen es muy grande');
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error('la imagen es muy grande');
    }
    chunks.push(value);
  }
  return { buffer: Buffer.concat(chunks), mime: res.headers.get('content-type') };
}

function queueImage(entry) {
  if (!entry.remoteImage || entry.localImage || pending.has(entry.key)) return;
  const last = lastTry.get(entry.key);
  if (last && Date.now() - last < RETRY_AFTER_MS) return;
  pending.add(entry.key);
  queue.push(entry.key);
  pump();
}

function pump() {
  while (active < MAX_DOWNLOADS_AT_ONCE && queue.length) {
    const key = queue.shift();
    active++;
    fetchImage(key).finally(() => {
      active--;
      pending.delete(key);
      pump();
      if (active === 0 && queue.length === 0) {
        const waiters = idleWaiters;
        idleWaiters = [];
        waiters.forEach((resolve) => resolve());
      }
    });
  }
}

async function fetchImage(key) {
  const url = load()[key]?.remoteImage;
  if (!url) return;
  try {
    const { buffer } = await download(url);
    // Se mira el contenido, no lo que diga el servidor: solo imágenes de verdad.
    const ext = imageTypeOf(buffer);
    if (!ext) throw new Error('no es una imagen');
    if (buffer.length > MAX_IMAGE_BYTES) throw new Error('la imagen es muy grande');
    const entry = load()[key];
    if (!entry) return; // se olvidó mientras bajaba
    entry.localImage = saveBuffer(CATEGORY, buffer, ext);
    lastTry.delete(key);
    scheduleSave(SAVE_SOON_MS);
    changed();
  } catch (err) {
    lastTry.set(key, Date.now());
    console.warn(`🎟️ No se pudo guardar la imagen del sticker ${String(key).slice(0, 24)}: ${err?.message || err}`);
  }
}

// ---- Límite ----

// Si hay demasiados, se olvidan los vistos hace más tiempo que no tienen
// sonido. Un sticker con sonido nunca se olvida.
function trimToLimit() {
  const all = load();
  let size = Object.keys(all).length;
  if (size <= limit) return;
  const candidates = Object.values(all)
    .filter((e) => !getStickerSoundForGift(e.key))
    .sort((a, b) => a.lastSeen - b.lastSeen);
  const removed = [];
  for (const entry of candidates) {
    if (size <= limit) break;
    delete all[entry.key];
    lastTry.delete(entry.key);
    removed.push(entry);
    size--;
  }
  // Borra las imágenes que ya nadie usa (dos stickers iguales comparten archivo;
  // un sonido puede usar la imagen de la biblioteca).
  const used = collectMediaUrls(getStickerSounds());
  for (const e of Object.values(all)) if (e.localImage) used.add(e.localImage);
  for (const entry of removed) {
    if (!entry.localImage || used.has(entry.localImage)) continue;
    const file = mediaPathFromUrl(entry.localImage);
    if (file) fs.rmSync(file, { force: true });
  }
}

// ---- Lo que usa el resto de StreamSync ----

function publicView(e) {
  return {
    key: e.key,
    // Para mostrar: la copia del equipo si la hay; si no, la de TikTok.
    image: e.localImage || e.remoteImage || null,
    remoteImage: e.remoteImage,
    firstSeen: e.firstSeen,
    lastSeen: e.lastSeen,
    count: e.count,
    nuevo: e.nuevo,
    hasSound: !!getStickerSoundForGift(e.key),
  };
}

// Llega un sticker del LIVE. Nunca lanza: si algo falla, el LIVE sigue igual.
export function seeSticker({ key, image } = {}) {
  try {
    if (!key) return null;
    key = String(key);
    const all = load();
    const now = Date.now();
    let entry = all[key];
    const isNew = !entry;
    if (isNew) {
      entry = all[key] = normalize(key, { firstSeen: now, lastSeen: now, count: 0 });
    }
    entry.count++;
    entry.lastSeen = now;
    // La dirección de TikTok puede cambiar: se guarda la más reciente.
    if (typeof image === 'string' && /^https?:\/\//i.test(image)) entry.remoteImage = image;
    queueImage(entry);

    if (isNew) {
      const hasSound = !!getStickerSoundForGift(key);
      entry.nuevo = !hasSound;
      trimToLimit();
      scheduleSave(SAVE_SOON_MS);
      if (!hasSound) announceNew();
      changed();
    } else {
      scheduleSave(SAVE_LATER_MS);
    }
    return publicView(entry);
  } catch (err) {
    console.error('🎟️ Biblioteca de stickers:', err?.message || err);
    return null;
  }
}

// Todos los stickers guardados, el visto más recientemente primero.
export function getStickerLibrary() {
  return Object.values(load())
    .sort((a, b) => b.lastSeen - a.lastSeen)
    .map(publicView);
}

export function countNewWithoutSound() {
  let n = 0;
  for (const e of Object.values(load())) if (e.nuevo && !getStickerSoundForGift(e.key)) n++;
  return n;
}

// El panel abrió la lista: ya no son «nuevos».
export function markStickersSeen() {
  let n = 0;
  for (const e of Object.values(load())) {
    if (e.nuevo) {
      e.nuevo = false;
      n++;
    }
  }
  if (n > 0) scheduleSave(SAVE_SOON_MS);
  changed();
  return n;
}

// Para avisar al panel cuando cambia algo que cuenta (por ejemplo, un sonido
// asignado o borrado).
export function notifyStickerLibraryChange() {
  changed();
}

export function onStickerLibraryChange(listener) {
  emitter.on('change', listener);
  return () => emitter.off('change', listener);
}

export function preloadStickerLibrary() {
  return load();
}

// Guarda ya lo pendiente (al cerrar StreamSync).
export function flushStickerLibrary() {
  saveNow();
}

// ---- Para pruebas ----

export function _setDownloaderForTests(fn) {
  download = fn || defaultDownload;
}

export function _setLimitForTests(n) {
  limit = n ?? DEFAULT_LIMIT;
}

export function _reloadForTests() {
  saveNow();
  cache = null;
  load();
}

export function _whenIdleForTests() {
  return new Promise((resolve) => {
    const done = () => setImmediate(resolve);
    if (active === 0 && queue.length === 0) done();
    else idleWaiters.push(done);
  });
}
