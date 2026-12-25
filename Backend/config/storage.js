// config/storage.js
//
// Guardado seguro de los archivos de ajustes (JSON).
//
// - Escribir: primero a un archivo temporal, luego se renombra encima del
//   bueno. Si se corta la luz a mitad, queda el archivo anterior entero; nunca
//   uno a medias.
// - Copias: antes de reemplazar un archivo se guarda una copia en
//   <datos>/copias/<nombre>/. Se conservan las últimas 5 (como mucho una cada
//   10 minutos, para que mover un deslizador no borre las copias buenas).
// - Leer: si el archivo está dañado, se aparta a copias/danados/, se recupera
//   la copia más reciente que esté bien y se avisa en pantalla.
// - Si algo no se puede guardar, se lanza un error con el motivo en español
//   para que el panel lo muestre (nada de errores que solo salen en consola).
import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import { getDataDir, dataFile } from './paths.js';

export const MAX_BACKUPS = 5;
const BACKUP_EVERY_MS = 10 * 60 * 1000;

const notices = [];
const emitter = new EventEmitter();
const lastBackupAt = new Map(); // nombre -> momento de la última copia en esta sesión

// ---- Avisos para la pantalla ----

// Con `id`, el aviso reemplaza al anterior que tenga el mismo id (en la lista
// y en pantalla): sirve para avisos que se repiten, como «3 stickers nuevos».
export function addNotice(level, message, { id } = {}) {
  const notice = { id: id || `aviso_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, level, message, at: Date.now() };
  if (id) {
    const old = notices.findIndex((n) => n.id === id);
    if (old >= 0) notices.splice(old, 1);
  }
  notices.push(notice);
  if (notices.length > 50) notices.shift();
  const log = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  log(`📣 ${message}`);
  emitter.emit('notice', notice);
  return notice;
}

export function getNotices() {
  return [...notices];
}

export function onNotice(listener) {
  emitter.on('notice', listener);
  return () => emitter.off('notice', listener);
}

// ---- Utilidades ----

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  // Año-mes-día-hora-minuto-segundo-milésima: ordenar por nombre = ordenar por fecha.
  const ms = String(date.getMilliseconds()).padStart(3, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}-${ms}`;
}

function humanDate(ms) {
  return new Date(ms).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'medium' });
}

function backupDir(name) {
  return path.join(getDataDir(), 'copias', name.replace(/\.json$/i, ''));
}

export function listBackups(name) {
  const dir = backupDir(name);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => {
      const full = path.join(dir, f);
      return { file: full, name: f, mtime: fs.statSync(full).mtimeMs };
    })
    // La más reciente primero (el nombre lleva la fecha con milésimas).
    .sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}

// Espera activa corta (solo se usa al reintentar un renombrado en Windows).
function pause(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function explain(err, file) {
  const where = path.basename(file);
  switch (err?.code) {
    case 'EACCES':
    case 'EPERM':
      return `No hay permiso para guardar ${where}. Revisa que la carpeta ${path.dirname(file)} no sea de solo lectura.`;
    case 'ENOSPC':
      return `No se pudo guardar ${where}: el disco está lleno.`;
    case 'EROFS':
      return `No se pudo guardar ${where}: el disco es de solo lectura.`;
    case 'EBUSY':
      return `No se pudo guardar ${where}: otro programa lo tiene abierto.`;
    default:
      return `No se pudo guardar ${where}: ${err?.message || err}`;
  }
}

// ---- Escritura ----

function makeBackup(name, file) {
  if (!fs.existsSync(file)) return;
  const dir = backupDir(name);
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, `${name.replace(/\.json$/i, '')}.${stamp()}.json`);
  fs.copyFileSync(file, target);
  lastBackupAt.set(name, Date.now());

  // Conserva solo las últimas MAX_BACKUPS.
  for (const old of listBackups(name).slice(MAX_BACKUPS)) {
    try {
      fs.rmSync(old.file, { force: true });
    } catch {
      /* una copia vieja que no se pudo borrar no es grave */
    }
  }
}

function shouldBackup(name) {
  const last = lastBackupAt.get(name);
  return last === undefined || Date.now() - last >= BACKUP_EVERY_MS;
}

// ¿Se está guardando bien? Último guardado bueno y último que falló (para
// «Preparar directo»).
// (n cuenta los guardados: dos en el mismo milisegundo no se confunden).
const saveHealth = { n: 0, okN: 0, okAt: 0, error: null };
export function getSaveHealth() {
  return { okN: saveHealth.okN, okAt: saveHealth.okAt, error: saveHealth.error ? { ...saveHealth.error } : null };
}

// Escribe texto de forma segura (temporal + renombrar). Lanza un error en
// español si no se puede.
export function writeFileSafe(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // En Windows el renombrado puede fallar un instante si el antivirus o el
    // indexador tienen el archivo abierto: se reintenta unas veces.
    for (let attempt = 1; ; attempt++) {
      try {
        fs.renameSync(tmp, file);
        break;
      } catch (err) {
        if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        pause(25 * attempt);
      }
    }
    saveHealth.okN = ++saveHealth.n;
    saveHealth.okAt = Date.now();
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      /* noop */
    }
    const error = new Error(explain(err, file));
    error.code = err.code;
    saveHealth.error = { n: ++saveHealth.n, at: Date.now(), message: error.message };
    throw error;
  }
}

// Guarda un JSON de la carpeta de datos. `backup: false` evita la copia (por
// ejemplo cuando ya se hizo una copia especial antes de una migración).
export function writeJson(name, data, { backup = true } = {}) {
  const file = dataFile(name);
  if (backup && shouldBackup(name)) {
    try {
      makeBackup(name, file);
    } catch (err) {
      // No poder hacer la copia no debe impedir guardar, pero se avisa.
      addNotice('warn', `No se pudo hacer la copia de seguridad de ${name}: ${err.message}`);
    }
  }
  writeFileSafe(file, JSON.stringify(data, null, 2));
}

// ---- Lectura con recuperación ----

function parseFile(file) {
  const text = fs.readFileSync(file, 'utf8');
  if (!text.trim()) throw new Error('el archivo está vacío');
  return JSON.parse(text);
}

// Lee un JSON de la carpeta de datos. Si no existe devuelve `fallback`. Si está
// dañado, lo aparta, recupera la copia más reciente que esté bien y avisa.
export function readJson(name, fallback = {}) {
  const file = dataFile(name);
  if (!fs.existsSync(file)) return fallback;

  try {
    return parseFile(file);
  } catch (err) {
    // 1) Apartar el archivo dañado (no se borra: puede servir para rescatar algo).
    const damagedDir = path.join(getDataDir(), 'copias', 'danados');
    fs.mkdirSync(damagedDir, { recursive: true });
    const damaged = path.join(damagedDir, `${name.replace(/\.json$/i, '')}.${stamp()}.json`);
    try {
      fs.renameSync(file, damaged);
    } catch {
      try {
        fs.copyFileSync(file, damaged);
      } catch {
        /* noop */
      }
    }

    // 2) Recuperar la copia buena más reciente.
    for (const backup of listBackups(name)) {
      try {
        const data = parseFile(backup.file);
        writeFileSafe(file, JSON.stringify(data, null, 2));
        addNotice(
          'warn',
          `El archivo ${name} estaba dañado. Se recuperó la copia del ${humanDate(backup.mtime)}. El archivo dañado quedó en copias/danados.`
        );
        return data;
      } catch {
        /* esa copia tampoco sirve: probar la anterior */
      }
    }

    addNotice(
      'error',
      `El archivo ${name} estaba dañado y no había copias buenas. Se empezó con los valores por defecto. El archivo dañado quedó en copias/danados.`
    );
    return fallback;
  }
}

// Para pruebas.
export function _resetStorageState() {
  notices.length = 0;
  lastBackupAt.clear();
}
