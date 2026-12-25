// Tarea 1.2: guardar siempre. Escritura segura, copias, recuperación de
// archivos dañados, errores visibles y traída de datos de la versión anterior.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { useTempDataDir } from './helpers/setup.js';

const dir = useTempDataDir();
const storage = await import('../config/storage.js');
const alertConfig = await import('../config/alertConfig.js');
const { importLegacyDataIfNeeded } = await import('../config/legacyImport.js');

const backendDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function clearDataDir() {
  for (const entry of fs.readdirSync(dir)) fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
  storage._resetStorageState();
}

beforeEach(clearDataDir);

test('guarda con temporal + renombrar y no deja archivos a medias', () => {
  storage.writeJson('prueba.json', { a: 1 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'prueba.json'), 'utf8')), { a: 1 });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')), []);
});

test('conserva solo las últimas 5 copias', () => {
  for (let i = 0; i < 9; i++) {
    storage._resetStorageState(); // simula que pasaron más de 10 minutos
    storage.writeJson('prueba.json', { vuelta: i });
  }
  const backups = storage.listBackups('prueba.json');
  assert.equal(backups.length, 5);
  // La copia más reciente es la versión anterior a la última escritura.
  assert.deepEqual(JSON.parse(fs.readFileSync(backups[0].file, 'utf8')), { vuelta: 7 });
});

test('mover un deslizador muchas veces no borra las copias buenas', () => {
  storage.writeJson('prueba.json', { v: 'bueno' });
  storage._resetStorageState();
  storage.writeJson('prueba.json', { v: 1 }); // copia de "bueno"
  for (let i = 2; i < 30; i++) storage.writeJson('prueba.json', { v: i }); // dentro de 10 min: sin copias nuevas
  const backups = storage.listBackups('prueba.json');
  assert.equal(backups.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(backups[0].file, 'utf8')), { v: 'bueno' });
});

test('si el archivo está dañado, recupera la copia más reciente y avisa', () => {
  storage.writeJson('alertConfig.json', { tts: { rate: 1.1 } });
  storage._resetStorageState();
  storage.writeJson('alertConfig.json', { tts: { rate: 1.4 } }); // copia de 1.1
  storage._resetStorageState();
  storage.writeJson('alertConfig.json', { tts: { rate: 1.7 } }); // copia de 1.4
  // Se daña a propósito (como si se hubiera cortado a mitad).
  fs.writeFileSync(path.join(dir, 'alertConfig.json'), '{"tts": {"rate": 1.');

  const data = storage.readJson('alertConfig.json', null);
  assert.deepEqual(data, { tts: { rate: 1.4 } });
  // El archivo bueno quedó restaurado y el dañado apartado (no borrado).
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'alertConfig.json'), 'utf8')), { tts: { rate: 1.4 } });
  assert.equal(fs.readdirSync(path.join(dir, 'copias', 'danados')).length, 1);
  const [notice] = storage.getNotices();
  assert.equal(notice.level, 'warn');
  assert.match(notice.message, /estaba dañado.*Se recuperó la copia/);
});

test('un archivo dañado sin copias: valores por defecto, aviso de error y el dañado se conserva', () => {
  fs.writeFileSync(path.join(dir, 'alertConfig.json'), 'esto no es JSON');
  const data = storage.readJson('alertConfig.json', null);
  assert.equal(data, null);
  assert.match(storage.getNotices()[0].message, /no había copias buenas/);
  const damaged = fs.readdirSync(path.join(dir, 'copias', 'danados'));
  assert.equal(fs.readFileSync(path.join(dir, 'copias', 'danados', damaged[0]), 'utf8'), 'esto no es JSON');
});

test('los ajustes dañados se recuperan al abrir (no vuelven a los de fábrica)', () => {
  alertConfig.loadConfig();
  alertConfig.updateConfig('tts', { rate: 1.3, blockedWords: ['spam'] });
  storage._resetStorageState();
  alertConfig.updateConfig('tts', { volume: 0.5 }); // deja copia con rate 1.3
  fs.writeFileSync(path.join(dir, 'alertConfig.json'), ''); // archivo vacío

  const config = alertConfig.loadConfig();
  assert.equal(config.tts.rate, 1.3);
  assert.deepEqual(config.tts.blockedWords, ['spam']);
  assert.ok(storage.getNotices().some((n) => /alertConfig\.json estaba dañado/.test(n.message)));
});

test('un ajuste guardado sigue ahí al reabrir la aplicación', () => {
  alertConfig.loadConfig();
  alertConfig.updateConfig('tts', { rate: 1.25 });
  // "Reabrir": otro proceso de Node lee la carpeta de datos desde cero.
  const script = `import('./config/alertConfig.js').then(m => console.log(m.loadConfig().tts.rate))`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: backendDir,
    env: { ...process.env, STREAMSYNC_DATA_DIR: dir },
    encoding: 'utf8',
  });
  assert.equal(child.stdout.trim(), '1.25', child.stderr);
});

test('si no se puede guardar, el error llega con el motivo en español', () => {
  alertConfig.loadConfig();
  // Una carpeta con el nombre del archivo hace imposible escribirlo.
  fs.rmSync(path.join(dir, 'alertConfig.json'), { force: true });
  fs.mkdirSync(path.join(dir, 'alertConfig.json'));
  assert.throws(() => alertConfig.updateConfig('tts', { rate: 0.9 }), /No (se pudo guardar|hay permiso para guardar) alertConfig\.json/);
});

test('trae los datos de la instalación anterior más reciente, solo copiando', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-viejo-'));
  const older = path.join(tmp, 'programa-viejo');
  const newer = path.join(tmp, 'repo-data');
  fs.mkdirSync(older);
  fs.mkdirSync(newer);
  fs.writeFileSync(path.join(older, 'alertConfig.json'), JSON.stringify({ tts: { rate: 0.5 } }));
  fs.writeFileSync(path.join(newer, 'alertConfig.json'), JSON.stringify({ tts: { rate: 1.9 } }));
  fs.writeFileSync(path.join(newer, 'stickerSounds.json'), JSON.stringify({ a: { soundData: 'x' } }));
  const old = new Date(Date.now() - 86_400_000);
  fs.utimesSync(path.join(older, 'alertConfig.json'), old, old);

  const result = importLegacyDataIfNeeded(dir, [older, newer]);
  assert.equal(result.from, newer);
  assert.deepEqual(result.files.sort(), ['alertConfig.json', 'stickerSounds.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'alertConfig.json'), 'utf8')).tts.rate, 1.9);
  // Los originales siguen en su sitio.
  assert.ok(fs.existsSync(path.join(newer, 'alertConfig.json')));
  assert.match(storage.getNotices().at(-1).message, /Se trajeron tus datos/);

  // Solo una vez: si se vuelve a llamar, no toca nada.
  fs.writeFileSync(path.join(dir, 'alertConfig.json'), JSON.stringify({ tts: { rate: 1.0 } }));
  assert.equal(importLegacyDataIfNeeded(dir, [older, newer]), null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'alertConfig.json'), 'utf8')).tts.rate, 1.0);
});

test('si la carpeta nueva ya tiene datos, no se pisan', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-viejo-'));
  fs.writeFileSync(path.join(tmp, 'alertConfig.json'), JSON.stringify({ tts: { rate: 0.5 } }));
  fs.writeFileSync(path.join(dir, 'alertConfig.json'), JSON.stringify({ tts: { rate: 1.2 } }));
  assert.equal(importLegacyDataIfNeeded(dir, [tmp]), null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'alertConfig.json'), 'utf8')).tts.rate, 1.2);
});
