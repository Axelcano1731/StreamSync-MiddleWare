// services/mediaStore.js
//
// Archivos de imagen, video y sonido de StreamSync.
//
// Antes cada video/sonido se guardaba DENTRO del JSON de ajustes como texto
// base64 ("data URL"). Eso hacía que alertMedia.json y entrances.json pesaran
// decenas de MB y que leerlos en cada evento congelara el servidor.
//
// Ahora cada archivo se guarda aparte en <datos>/media/<categoría>/ y el JSON
// solo lleva su dirección, por ejemplo "/media/alertas/3fa9c0d1e2.mp4". El
// servidor los sirve en /media/... El nombre del archivo es la huella de su
// contenido, así el mismo archivo subido dos veces ocupa una sola copia.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { getDataDir } from '../config/paths.js';

export const MEDIA_URL_PREFIX = '/media/';

const EXT_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/ogg': 'ogv',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
  'audio/ogg': 'ogg',
  'audio/webm': 'weba',
  'audio/aac': 'aac',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
};

export function mediaRoot() {
  return path.join(getDataDir(), 'media');
}

export function isDataUrl(value) {
  return typeof value === 'string' && value.startsWith('data:') && value.slice(0, 200).includes(';base64,');
}

export function isMediaUrl(value) {
  return typeof value === 'string' && value.startsWith(MEDIA_URL_PREFIX);
}

// Ruta en disco de una dirección /media/..., sin dejar salir de la carpeta.
export function mediaPathFromUrl(url) {
  if (!isMediaUrl(url)) return null;
  const rel = decodeURIComponent(url.slice(MEDIA_URL_PREFIX.length));
  const root = mediaRoot();
  const full = path.resolve(root, rel);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

// Guarda un archivo que llega como data URL y devuelve su dirección /media/...
export function saveDataUrl(category, dataUrl) {
  const head = /^data:([^;,]*)((?:;[^;,]*)*);base64,/.exec(dataUrl.slice(0, 300));
  if (!head) throw new Error('El archivo no tiene un formato válido');
  const mime = (head[1] || 'application/octet-stream').toLowerCase();
  const buffer = Buffer.from(dataUrl.slice(head[0].length), 'base64');
  if (buffer.length === 0) throw new Error('El archivo está vacío');

  const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24);
  const name = `${hash}.${EXT_BY_MIME[mime] || 'bin'}`;
  const dir = path.join(mediaRoot(), category);
  const full = path.join(dir, name);
  fs.mkdirSync(dir, { recursive: true });

  const alreadyThere = fs.existsSync(full) && fs.statSync(full).size === buffer.length;
  if (!alreadyThere) {
    // Primero a un temporal y luego se renombra: nunca queda un archivo a medias.
    const tmp = `${full}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, full);
  }
  return `${MEDIA_URL_PREFIX}${category}/${name}`;
}

// Pasa a archivos aparte todos los campos data URL de una entrada (objeto plano).
// Devuelve cuántos campos cambió.
export function externalizeEntry(category, entry) {
  if (!entry || typeof entry !== 'object') return 0;
  let changed = 0;
  for (const [field, value] of Object.entries(entry)) {
    if (isDataUrl(value)) {
      entry[field] = saveDataUrl(category, value);
      changed++;
    }
  }
  return changed;
}

// Todas las direcciones /media/... que usa un conjunto de entradas.
export function collectMediaUrls(all) {
  const used = new Set();
  for (const entry of Object.values(all || {})) {
    if (!entry || typeof entry !== 'object') continue;
    for (const value of Object.values(entry)) if (isMediaUrl(value)) used.add(value);
  }
  return used;
}

// Borra el archivo de una dirección si ya ninguna entrada lo usa.
export function removeIfUnused(url, all) {
  if (!isMediaUrl(url)) return false;
  if (collectMediaUrls(all).has(url)) return false;
  const full = mediaPathFromUrl(url);
  if (!full) return false;
  try {
    fs.rmSync(full, { force: true });
    return true;
  } catch {
    return false;
  }
}

// Borra los archivos que dejó de usar una entrada al cambiar (comparando la
// versión anterior con la nueva y con el resto de entradas).
export function cleanupReplaced(before, all) {
  if (!before || typeof before !== 'object') return;
  for (const value of Object.values(before)) {
    if (isMediaUrl(value)) removeIfUnused(value, all);
  }
}
