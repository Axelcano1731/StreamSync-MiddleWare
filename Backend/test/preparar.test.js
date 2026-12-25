// Tarea 2.1: «Preparar directo».
// - En verde o rojo: TikTok, tu página de alertas abierta en Streamlabs,
//   sonidos y guardado (la voz la revisa el panel, que es donde suena).
// - Si algo está en rojo, dice qué hacer.
// - Un botón abre Voicemeeter, Streamlabs y los programas que elijas: solo
//   los que están cerrados, Voicemeeter primero.
// - Solo el panel (con su clave) puede ver la lista y abrir programas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { useTempDataDir, sleep } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';
import { createFakeLive } from './helpers/fakeTikTok.js';
import { createFakePage } from './helpers/fakePage.js';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

const KEY = 'clave-panel-prueba-0123456789';
const SOUND = 'data:audio/mpeg;base64,' + Buffer.from('sonido-de-prueba').toString('base64');

let dir;
let progDir;
let base;
let io;
let server;
let panel;
let preparar;
let controller;
let tiktokService;
let stickers;
let storage;
let launched = [];
let running = new Set();

const ver = async () => {
  const res = await panel.emitWithAck('verPreparar');
  assert.equal(res.ok, true, JSON.stringify(res));
  return res;
};
const fakeExe = (name) => {
  const file = path.join(progDir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'programa de prueba');
  return file;
};

before(async () => {
  dir = useTempDataDir();
  progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-programas-'));
  server = await import('../Server.js');
  preparar = await import('../services/preparar.js');
  controller = await import('../controllers/tiktokController.js');
  tiktokService = await import('../services/tiktokService.js');
  stickers = await import('../services/stickerSoundService.js');
  storage = await import('../config/storage.js');

  preparar._setKnownProgramsForTests([
    { id: 'voicemeeter', nombre: 'Voicemeeter', candidatos: [fakeExe('VB/voicemeeterpro.exe')], proceso: /^voicemeeter/i, abrir: true },
    { id: 'streamlabs', nombre: 'Streamlabs', candidatos: [fakeExe('Streamlabs OBS/Streamlabs OBS.exe')], proceso: /^streamlabs obs\.exe$/i, abrir: true },
    { id: 'no-instalado', nombre: 'No instalado', candidatos: [path.join(progDir, 'no-existe.exe')], proceso: /^nada/i, abrir: true },
  ]);
  preparar._setProcessListerForTests(async () => running);
  preparar._setLauncherForTests(async (ruta) => {
    launched.push(ruta);
  });
  preparar._setWaitAfterVoicemeeterForTests(0);

  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;
  io = started.io;
  panel = await connectSocket(base, { auth: { key: KEY } });
});

after(async () => {
  panel?.close();
  await server.stopBackendServer();
  fs.rmSync(progDir, { recursive: true, force: true });
});

test('TikTok: sin usuario está en rojo y dice qué hacer', async () => {
  const { checks } = await ver();
  assert.equal(checks.tiktok.estado, 'mal');
  assert.match(checks.tiktok.queHacer, /usuario/i);
  assert.equal(checks.tiktok.ir, 'conectar');
});

test('TikTok: esperando el LIVE (se conecta solo) y luego conectado en verde', async () => {
  const offline = createFakeLive({ isLive: false });
  tiktokService.setConnectionFactory(offline.factory);
  await controller.connectToTikTok('prueba', io);
  await sleep(50);
  let { checks } = await ver();
  assert.equal(checks.tiktok.estado, 'espera', JSON.stringify(checks.tiktok));
  assert.match(checks.tiktok.titulo, /esperando/i);
  controller.disconnectFromTikTok();

  const live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  ({ checks } = await ver());
  assert.equal(checks.tiktok.estado, 'ok', JSON.stringify(checks.tiktok));
  assert.match(checks.tiktok.titulo, /@prueba/);
  controller.disconnectFromTikTok();
  ({ checks } = await ver());
  assert.equal(checks.tiktok.estado, 'mal', 'desconectado a mano: rojo');
  assert.match(checks.tiktok.queHacer, /Conectar/);
});

test('página de alertas: roja si no está abierta; verde al abrirse; avisa si está dos veces', async () => {
  let { checks } = await ver();
  assert.equal(checks.pagina.estado, 'mal');
  assert.match(checks.pagina.queHacer, /Mis alertas/);

  // El panel (con su clave) no cuenta como página de alertas.
  const otroPanel = await connectSocket(base, { auth: { key: KEY }, origin: 'null' });
  const uno = await connectSocket(base);
  uno.emit('getMisAlertasConfig', { pagina: 'tiktok-juego.html' });
  await sleep(60);
  ({ checks } = await ver());
  assert.equal(checks.pagina.estado, 'ok', JSON.stringify(checks.pagina));
  assert.match(checks.pagina.titulo, /tiktok-juego\.html/);

  const dos = await connectSocket(base);
  dos.emit('getMisAlertasConfig', { pagina: 'tiktok-juego.html' });
  await sleep(60);
  ({ checks } = await ver());
  assert.equal(checks.pagina.estado, 'ok');
  assert.match(checks.pagina.detalle, /2 veces/);
  assert.match(checks.pagina.detalle, /Twitch/, 'recuerda que en Twitch no van');

  uno.close();
  dos.close();
  otroPanel.close();
  await sleep(80);
  ({ checks } = await ver());
  assert.equal(checks.pagina.estado, 'mal', 'al cerrarse vuelve a rojo');
});

test('tu página (con el script de StreamSync) se presenta al conectarse y al reconectarse', () => {
  const page = createFakePage();
  page.context.location.pathname = '/mis-alertas/tiktok-juego.html';
  const fixture = path.join(HERE, 'fixtures', 'mis-alertas');
  page.run(fs.readFileSync(path.join(fixture, 'textos.js'), 'utf8'), 'textos.js');
  page.run(fs.readFileSync(path.join(fixture, 'alertas.js'), 'utf8'), 'alertas.js');
  page.run(fs.readFileSync(path.join(HERE, '..', 'overlay', 'mis-alertas', 'puente.js'), 'utf8'), 'puente.js');
  const hola = [];
  page.socket.on('getMisAlertasConfig', (d) => hola.push(d));
  page.socket.emit('connect');
  page.socket.emit('connect');
  assert.deepEqual(JSON.parse(JSON.stringify(hola)), [{ pagina: 'tiktok-juego.html' }, { pagina: 'tiktok-juego.html' }]);
});

test('página abierta desde el archivo (como antes): funciona, pero avisa que le falta lo nuevo', async () => {
  const deArchivo = await connectSocket(base, { origin: 'http://absolute' });
  try {
    await sleep(60);
    const { checks, paginas } = await ver();
    assert.equal(checks.pagina.estado, 'espera', JSON.stringify(checks.pagina));
    assert.match(checks.pagina.queHacer, /Mis alertas/);
    assert.equal(paginas.filter((p) => p.tipo === 'archivo').length, 1);
  } finally {
    deArchivo.close();
  }
});

test('otras páginas de StreamSync abiertas (overlays) se ven en la lista', async () => {
  const overlay = await connectSocket(base, { namespace: '/overlay' });
  try {
    await sleep(60);
    const { paginas } = await ver();
    assert.equal(paginas.filter((p) => p.tipo === 'overlay').length, 1);
  } finally {
    overlay.close();
  }
});

test('sonidos: verde con sus archivos; rojo y con el nombre si falta alguno', async () => {
  let { checks } = await ver();
  assert.equal(checks.sonidos.estado, 'espera', 'sin sonidos todavía');
  stickers.setStickerSound('Rose', { fileName: 'aplausos.mp3', soundData: SOUND, volume: 0.9, label: 'Rose', type: 'gift' });
  stickers.setStickerSound('Galaxy', { fileName: 'galaxia.mp3', soundData: SOUND, volume: 0.9, label: 'Galaxy', type: 'gift' });
  ({ checks } = await ver());
  assert.equal(checks.sonidos.estado, 'ok', JSON.stringify(checks.sonidos));
  assert.match(checks.sonidos.titulo, /2 sonidos/);
  assert.match(checks.sonidos.prueba.url, /^\/media\//, 'trae un sonido para «Probar»');

  const media = await import('../services/mediaStore.js');
  fs.rmSync(media.mediaPathFromUrl(stickers.getStickerSounds().Galaxy.soundData));
  ({ checks } = await ver());
  assert.equal(checks.sonidos.estado, 'mal');
  assert.match(checks.sonidos.detalle, /Galaxy/);
  assert.equal(checks.sonidos.ir, 'stickers');
});

test('guardado: verde si se puede escribir; rojo si un guardado falló (y vuelve a verde)', async () => {
  let { checks } = await ver();
  assert.equal(checks.guardado.estado, 'ok', JSON.stringify(checks.guardado));
  assert.ok(!fs.readdirSync(dir).some((f) => f.includes('prueba-guardado')), 'la prueba no deja archivos');

  // Un archivo donde debería haber una carpeta: no se puede guardar ahí.
  const blocker = path.join(dir, 'bloqueo');
  fs.writeFileSync(blocker, 'x');
  assert.throws(() => storage.writeFileSafe(path.join(blocker, 'a.json'), '{}'));
  preparar._forgetCacheForTests();
  ({ checks } = await ver());
  assert.equal(checks.guardado.estado, 'mal');
  assert.match(checks.guardado.detalle, /no se pudo|no se puede/i);

  storage.writeJson('otra-cosa.json', { ok: true });
  preparar._forgetCacheForTests();
  ({ checks } = await ver());
  assert.equal(checks.guardado.estado, 'ok', 'un guardado bueno después: verde otra vez');
});

test('guardado: avisa si queda poco espacio en el disco', async () => {
  preparar._setFreeSpaceForTests(50 * 1024 * 1024);
  preparar._forgetCacheForTests();
  try {
    const { checks } = await ver();
    assert.equal(checks.guardado.estado, 'mal');
    assert.match(checks.guardado.titulo, /espacio/i);
  } finally {
    preparar._setFreeSpaceForTests(null);
    preparar._forgetCacheForTests();
  }
});

test('programas: encuentra Voicemeeter y Streamlabs; abre solo los cerrados, Voicemeeter primero', async () => {
  let { programas } = await ver();
  assert.deepEqual(
    programas.map((p) => [p.nombre, p.abrir, p.encontrado]),
    [
      ['Voicemeeter', true, true],
      ['Streamlabs', true, true],
    ],
    'el que no está instalado no aparece',
  );

  running = new Set();
  launched = [];
  let res = await panel.emitWithAck('abrirProgramas');
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(launched.map((p) => path.basename(p)), ['voicemeeterpro.exe', 'Streamlabs OBS.exe']);

  running = new Set(['voicemeeterpro.exe']);
  launched = [];
  res = await panel.emitWithAck('abrirProgramas');
  assert.deepEqual(launched.map((p) => path.basename(p)), ['Streamlabs OBS.exe'], 'Voicemeeter ya estaba abierto');
  assert.equal(res.resultados.find((r) => r.nombre === 'Voicemeeter').estado, 'ya-abierto');
  ({ programas } = await ver());
  assert.equal(programas.find((p) => p.nombre === 'Voicemeeter').abierto, true);
  assert.equal(programas.find((p) => p.nombre === 'Streamlabs').abierto, false);
});

test('agregar un programa: solo .exe o .lnk que existan; se puede apagar y quitar', async () => {
  const juego = fakeExe('Juegos/Mi Juego.exe');
  let res = await panel.emitWithAck('updateProgramas', { agregar: { ruta: juego } });
  assert.equal(res.ok, true, JSON.stringify(res));
  let { programas } = await ver();
  const nuevo = programas.find((p) => p.nombre === 'Mi Juego');
  assert.ok(nuevo, 'aparece con su nombre');
  assert.equal(nuevo.abrir, true);

  res = await panel.emitWithAck('updateProgramas', { agregar: { ruta: path.join(progDir, 'nada.exe') } });
  assert.equal(res.ok, false);
  assert.match(res.error, /no encontr/i);
  const texto = fakeExe('notas.txt');
  res = await panel.emitWithAck('updateProgramas', { agregar: { ruta: texto } });
  assert.equal(res.ok, false);
  assert.match(res.error, /\.exe/);

  await panel.emitWithAck('updateProgramas', { abrir: { [nuevo.id]: false } });
  running = new Set(['voicemeeterpro.exe', 'streamlabs obs.exe']);
  launched = [];
  await panel.emitWithAck('abrirProgramas');
  assert.deepEqual(launched, [], 'apagado: no se abre');

  await panel.emitWithAck('updateProgramas', { quitar: nuevo.id });
  ({ programas } = await ver());
  assert.equal(programas.find((p) => p.nombre === 'Mi Juego'), undefined);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'preparar.json'), 'utf8'));
  assert.equal(saved.programas.some((p) => p.nombre === 'Mi Juego'), false);
});

test('si un programa no abre, lo dice (no solo en la consola)', async () => {
  preparar._setLauncherForTests(async () => {
    throw Object.assign(new Error('spawn UNKNOWN'), { code: 'UNKNOWN' });
  });
  try {
    running = new Set();
    const res = await panel.emitWithAck('abrirProgramas');
    const fallo = res.resultados.find((r) => r.nombre === 'Voicemeeter');
    assert.equal(fallo.estado, 'error');
    assert.match(fallo.mensaje, /No se pudo abrir Voicemeeter/);
    assert.ok(panel.got('aviso').some((a) => /No se pudo abrir Voicemeeter/.test(a.message)), 'aviso en pantalla');
  } finally {
    preparar._setLauncherForTests(async (ruta) => launched.push(ruta));
  }
});

test('abrir de verdad un archivo que no es un programa da un error claro', async () => {
  const falso = fakeExe('roto.exe');
  await assert.rejects(preparar._realLaunchForTests(falso), (err) => /No se pudo abrir/.test(err.message));
});

test('los programas que se abren no heredan los ajustes internos de Electron', () => {
  const env = preparar.cleanEnv({ PATH: 'C:\\Windows', ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1', NODE_OPTIONS: '--x' });
  assert.deepEqual(env, { PATH: 'C:\\Windows' });
});

test('una página (sin la clave del panel) no puede ver la lista ni abrir programas', async () => {
  const pagina = await connectSocket(base);
  try {
    launched = [];
    let res = await pagina.emitWithAck('abrirProgramas');
    assert.equal(res.ok, false);
    res = await pagina.emitWithAck('verPreparar');
    assert.equal(res.ok, false);
    res = await pagina.emitWithAck('updateProgramas', { agregar: { ruta: 'C:\\Windows\\System32\\calc.exe' } });
    assert.equal(res.ok, false);
    assert.deepEqual(launched, []);
  } finally {
    pagina.close();
  }
});
