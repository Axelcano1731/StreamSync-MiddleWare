// config/paths.js
//
// Dónde viven los datos de StreamSync (ajustes, sonidos, alertas, entradas...).
// Todos los servicios piden aquí la ruta de sus archivos, en vez de calcularla
// cada uno por su cuenta. Así las pruebas pueden usar una carpeta temporal y la
// aplicación puede mover los datos sin tocar cada servicio.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Carpeta de datos antigua: dentro del propio Backend.
const LEGACY_DATA_DIR = path.join(__dirname, '..', 'data');

let dataDir = null;

// La aplicación (o una prueba) puede fijar la carpeta de datos al arrancar.
export function configurePaths({ dataDir: dir } = {}) {
  if (dir) dataDir = path.resolve(dir);
}

export function getDataDir() {
  if (!dataDir) {
    dataDir = process.env.STREAMSYNC_DATA_DIR
      ? path.resolve(process.env.STREAMSYNC_DATA_DIR)
      : LEGACY_DATA_DIR;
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
