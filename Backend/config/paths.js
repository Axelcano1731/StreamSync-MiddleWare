// config/paths.js
//
// Dónde viven los datos de StreamSync (ajustes, sonidos, alertas, entradas...).
//
// Desde la 1.1.0 los datos están en la carpeta del usuario de Windows:
//   %APPDATA%\StreamSync\datos
// Ahí siempre hay permiso de escritura (aunque la app se instale para todos los
// usuarios) y una actualización no la borra. Antes vivían dentro de la carpeta
// del programa (Backend/data); legacyImport.js los trae la primera vez.
//
// Todos los servicios piden aquí la ruta de sus archivos. La app (Electron)
// fija la carpeta al arrancar; las pruebas usan STREAMSYNC_DATA_DIR.
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Carpeta de datos antigua: dentro del propio Backend.
const LEGACY_DATA_DIR = path.join(__dirname, '..', 'data');

let dataDir = null;

// Carpeta del usuario donde Windows guarda datos de programas (%APPDATA%).
export function getAppDataRoot() {
  if (process.env.APPDATA) return process.env.APPDATA;
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
}

export function getDefaultDataDir() {
  return path.join(getAppDataRoot(), 'StreamSync', 'datos');
}

// La aplicación (o una prueba) puede fijar la carpeta de datos al arrancar.
export function configurePaths({ dataDir: dir } = {}) {
  if (dir) dataDir = path.resolve(dir);
}

export function getDataDir() {
  if (!dataDir) {
    dataDir = process.env.STREAMSYNC_DATA_DIR
      ? path.resolve(process.env.STREAMSYNC_DATA_DIR)
      : getDefaultDataDir();
  }
  fs.mkdirSync(dataDir, { recursive: true });
  return dataDir;
}

// Ruta completa de un archivo dentro de la carpeta de datos.
export function dataFile(name) {
  return path.join(getDataDir(), name);
}

export function getLegacyDataDir() {
  return LEGACY_DATA_DIR;
}
