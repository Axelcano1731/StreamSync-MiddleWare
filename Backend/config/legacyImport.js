// config/legacyImport.js
//
// La primera vez que se abre la 1.1.0, trae los datos de la instalación
// anterior (que los guardaba dentro de la carpeta del programa) a la nueva
// carpeta de datos. Solo COPIA: los archivos originales no se tocan.
//
// Si hay varias carpetas antiguas, se elige la que tenga los cambios más
// recientes. Al terminar se deja migracion.json para no repetirlo nunca.
import fs from 'fs';
import path from 'path';
import { getAppDataRoot, getLegacyDataDir } from './paths.js';
import { addNotice } from './storage.js';

export const KNOWN_FILES = [
  'alertConfig.json',
  'alertMedia.json',
  'entrances.json',
  'stickerSounds.json',
  'gameActions.json',
  'spotifyAuth.json',
];

export const MARKER = 'migracion.json';

// Carpetas donde pueden estar los datos de versiones anteriores.
export function legacyCandidates(extra = []) {
  const env = process.env;
  const fromInstall = (root) => (root ? path.join(root, 'StreamSync', 'resources', 'Backend', 'data') : null);
  const list = [
    ...extra,
    // Copia que hace el instalador nuevo antes de quitar la versión vieja.
    path.join(getAppDataRoot(), 'StreamSync', 'datos-instalacion-anterior'),
    // Junto al propio código (modo desarrollo: Backend/data del repositorio).
    getLegacyDataDir(),
    // Instalación "solo para mí" y "para todos los usuarios".
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs', 'StreamSync', 'resources', 'Backend', 'data') : null,
    fromInstall(env.ProgramFiles),
    fromInstall(env['ProgramFiles(x86)']),
    // Si Windows desvió las escrituras de Archivos de programa al VirtualStore.
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'VirtualStore', 'Program Files', 'StreamSync', 'resources', 'Backend', 'data') : null,
  ];
  return [...new Set(list.filter(Boolean).map((p) => path.resolve(p)))];
}

function newestChange(dir) {
  let newest = 0;
  let count = 0;
  for (const name of KNOWN_FILES) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    count++;
    newest = Math.max(newest, fs.statSync(file).mtimeMs);
  }
  return { newest, count };
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  }
}

// Devuelve { from, files } si trajo datos, o null si no hizo nada.
export function importLegacyDataIfNeeded(dataDir, candidates = legacyCandidates()) {
  const marker = path.join(dataDir, MARKER);
  if (fs.existsSync(marker)) return null;

  const writeMarker = (info) => {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ ...info, fecha: new Date().toISOString() }, null, 2));
  };

  // Si la carpeta nueva ya tiene datos, no se pisa nada.
  if (KNOWN_FILES.some((name) => fs.existsSync(path.join(dataDir, name)))) {
    writeMarker({ desde: null, motivo: 'la carpeta de datos ya tenía archivos' });
    return null;
  }

  const target = path.resolve(dataDir);
  const best = candidates
    .filter((dir) => path.resolve(dir) !== target && fs.existsSync(dir))
    .map((dir) => ({ dir, ...newestChange(dir) }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.newest - a.newest)[0];

  if (!best) {
    writeMarker({ desde: null, motivo: 'no se encontraron datos anteriores' });
    return null;
  }

  const files = [];
  fs.mkdirSync(dataDir, { recursive: true });
  for (const name of KNOWN_FILES) {
    const src = path.join(best.dir, name);
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, path.join(dataDir, name));
    files.push(name);
  }
  // Por si la carpeta antigua ya tenía archivos de media separados.
  const media = path.join(best.dir, 'media');
  if (fs.existsSync(media)) copyDir(media, path.join(dataDir, 'media'));

  writeMarker({ desde: best.dir, archivos: files });
  addNotice('info', `Se trajeron tus datos de la versión anterior (${files.length} archivos) desde ${best.dir}. La carpeta original no se tocó.`);
  return { from: best.dir, files };
}
