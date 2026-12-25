// services/mediaJsonStore.js
//
// Ajustes guardados en un JSON que puede llevar imágenes, videos o sonidos
// (alertas, entradas y sonidos de stickers).
//
// - Se leen del disco UNA vez y quedan en memoria. Cada evento del LIVE usa la
//   copia en memoria: ya no se relee el archivo.
// - Solo se escribe en el disco cuando algo cambia.
// - Si el archivo todavía trae archivos en base64 (formato antiguo), se
//   migran una sola vez: cada archivo pasa a <datos>/media/<categoría>/ y antes
//   de reescribir el JSON se guarda una copia del original en
//   <datos>/copias/antes-de-separar-media/.
import fs from 'fs';
import path from 'path';
import { dataFile, getDataDir } from '../config/paths.js';
import { readJson, writeJson } from '../config/storage.js';
import { externalizeEntry, isDataUrl, cleanupReplaced } from './mediaStore.js';

function countDataUrls(all) {
  let n = 0;
  for (const entry of Object.values(all)) {
    if (!entry || typeof entry !== 'object') continue;
    for (const value of Object.values(entry)) if (isDataUrl(value)) n++;
  }
  return n;
}

export function createMediaJsonStore({ fileName, category }) {
  let cache = null;

  const file = () => dataFile(fileName);

  // Si el archivo está dañado, readJson recupera la última copia buena y avisa.
  function readFromDisk() {
    const parsed = readJson(fileName, {});
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  }

  // Migración del formato antiguo (archivos en base64 dentro del JSON).
  function migrate(all) {
    const pending = countDataUrls(all);
    if (pending === 0) return 0;

    const started = Date.now();
    // 1) Copia del original, tal cual, antes de tocar nada.
    const backupDir = path.join(getDataDir(), 'copias', 'antes-de-separar-media');
    fs.mkdirSync(backupDir, { recursive: true });
    let backup = path.join(backupDir, fileName);
    if (fs.existsSync(backup)) backup = path.join(backupDir, `${Date.now()}-${fileName}`);
    if (fs.existsSync(file())) fs.copyFileSync(file(), backup);

    // 2) Cada archivo a su carpeta; en el JSON queda solo la dirección.
    for (const entry of Object.values(all)) externalizeEntry(category, entry);

    // 3) Se reescribe el JSON ligero (temporal + renombrar: o queda el viejo o el
    //    nuevo). Sin copia normal: la copia del original ya se hizo arriba.
    writeJson(fileName, all, { backup: false });
    console.log(`📦 ${fileName}: ${pending} archivo(s) separados en media/${category} en ${Date.now() - started} ms (copia del original en copias/antes-de-separar-media)`);
    return pending;
  }

  function load() {
    if (cache) return cache;
    const all = readFromDisk();
    migrate(all);
    cache = all;
    return cache;
  }

  // Cambia una entrada y la guarda. Si no se puede guardar, deja la entrada
  // como estaba (en memoria y en disco) y lanza el error en español.
  function commit(key, next) {
    const all = load();
    const had = Object.prototype.hasOwnProperty.call(all, key);
    const before = had ? all[key] : undefined;
    if (next === undefined) delete all[key];
    else all[key] = next;
    try {
      writeJson(fileName, all);
    } catch (err) {
      if (had) all[key] = before;
      else delete all[key];
      throw err;
    }
    // Solo se borran archivos de su propia carpeta (nunca los de otra parte).
    if (before) cleanupReplaced(before, all, { category });
    return all;
  }

  return {
    // Todo el contenido (en memoria).
    all: load,
    get(key) {
      return load()[key] || null;
    },
    // Crea o reemplaza una entrada. Los campos data URL pasan a archivo.
    put(key, entry) {
      const next = { ...entry };
      externalizeEntry(category, next);
      return commit(key, next);
    },
    // Mezcla campos en una entrada (la crea si no existe y `create` es true).
    merge(key, partial, { create = true } = {}) {
      const all = load();
      if (!all[key] && !create) return all;
      const next = { ...(all[key] || {}), ...partial };
      externalizeEntry(category, next);
      return commit(key, next);
    },
    // Borra un campo de una entrada, o la entrada completa si no hay campo.
    remove(key, field) {
      const all = load();
      if (!all[key]) return all;
      if (!field) return commit(key, undefined);
      const next = { ...all[key] };
      delete next[field];
      return commit(key, next);
    },
    // Para pruebas: olvida la copia en memoria.
    _reset() {
      cache = null;
    },
  };
}
