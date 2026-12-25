// Tarea 2.4: «Mis alertas» dentro de StreamSync.
// - Se importa la carpeta de la página de alertas propia (HTML, alertas.js,
//   textos.js, videos): StreamSync guarda una copia y la sirve en
//   /mis-alertas/... La carpeta original no se toca.
// - Frases, volumen y encendido se cambian desde el panel; la página abierta
//   lo recibe al momento. textos.js se lee sin correr su código.
// - El diseño no cambia: los archivos se sirven tal cual; solo se agrega un
//   script pequeño de StreamSync después de alertas.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempDataDir, sleep } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';
import { createFakePage } from './helpers/fakePage.js';

const KEY = 'clave-panel-prueba-0123456789';
const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'mis-alertas');

let dir;
let src;
let base;
let server;
let panel;

const read = (p) => fs.readFileSync(p);
const snapshot = (folder) =>
  Object.fromEntries(fs.readdirSync(folder).map((f) => [f, read(path.join(folder, f)).toString('base64')]));

before(async () => {
  dir = useTempDataDir();
  // Copia de la página de ejemplo, como si fuera la carpeta de la persona.
  src = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-alertas-'));
  for (const f of fs.readdirSync(FIXTURE)) fs.copyFileSync(path.join(FIXTURE, f), path.join(src, f));
  server = await import('../Server.js');
  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;
  panel = await connectSocket(base, { auth: { key: KEY } });
});

after(async () => {
  panel?.close();
  await server.stopBackendServer();
  fs.rmSync(src, { recursive: true, force: true });
});

test('antes de importar, la dirección dice qué hacer', async () => {
  const res = await fetch(`${base}/mis-alertas/tiktok-juego.html`);
  assert.equal(res.status, 404);
  assert.match(await res.text(), /Mis alertas/);
  const state = await panel.emitWithAck('getMisAlertas');
  assert.equal(state.importada, false);
});

test('una carpeta que no existe o sin página da un aviso claro', async () => {
  let res = await panel.emitWithAck('importarMisAlertas', { carpeta: path.join(src, 'no-existe') });
  assert.equal(res.ok, false);
  assert.match(res.error, /no existe/i);
  const vacia = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-vacia-'));
  try {
    res = await panel.emitWithAck('importarMisAlertas', { carpeta: vacia });
    assert.equal(res.ok, false);
    assert.match(res.error, /\.html/);
  } finally {
    fs.rmSync(vacia, { recursive: true, force: true });
  }
});

test('sin la clave del panel no se puede importar', async () => {
  const listener = await connectSocket(base);
  try {
    const res = await listener.emitWithAck('importarMisAlertas', { carpeta: src });
    assert.equal(res.ok, false);
  } finally {
    listener.close();
  }
});

test('importar copia la carpeta y no toca la original; textos.js se lee sin correrlo', async () => {
  const before = snapshot(src);
  const res = await panel.emitWithAck('importarMisAlertas', { carpeta: src });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(snapshot(src), before, 'la carpeta original queda igual');
  assert.deepEqual(res.paginas, ['tiktok-juego.html']);
  assert.match(res.urls[0], /^http:\/\/127\.0\.0\.1:\d+\/mis-alertas\/tiktok-juego\.html$/);
  assert.deepEqual(read(path.join(dir, 'mis-alertas', 'seguidor.webm')), read(path.join(src, 'seguidor.webm')));
  const cfg = res.config;
  assert.equal(cfg.textos.seguidor, 'se unió a la prueba');
  assert.equal(cfg.textos.suscriptor, 'apoya la prueba');
  assert.equal(cfg.textos.web, 'visita http://ejemplo.invalid');
  assert.equal(cfg.textos.volumen, 0.9);
  assert.equal(cfg.textos.asomarse, 0);
  assert.deepEqual(cfg.tipos, ['seguidor', 'rosa', 'regalo', 'suscriptor']);
  assert.equal(globalThis.textosEjecutado, undefined, 'el código de textos.js no se ejecutó');
});

test('StreamSync sirve la página tal cual, con su script al final y sin caché', async () => {
  const res = await fetch(`${base}/mis-alertas/tiktok-juego.html`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
  const html = await res.text();
  const original = fs.readFileSync(path.join(src, 'tiktok-juego.html'), 'utf8');
  const puente = '<script src="/mis-alertas/_streamsync/puente.js"></script>';
  assert.equal(html.replace(puente, ''), original, 'lo demás queda igual');
  assert.ok(html.indexOf(puente) > html.indexOf('<script src="alertas.js"></script>'), 'el script va después de alertas.js');

  const video = await fetch(`${base}/mis-alertas/seguidor.webm`);
  assert.deepEqual(Buffer.from(await video.arrayBuffer()), read(path.join(src, 'seguidor.webm')));
  const textos = await (await fetch(`${base}/mis-alertas/textos.js`)).text();
  assert.match(textos, /const TEXTOS = /);
  assert.match(textos, /se unió a la prueba/);
  assert.equal((await fetch(`${base}/mis-alertas/_streamsync/puente.js`)).status, 200);
});

test('no se puede salir de la carpeta de las alertas', async () => {
  fs.writeFileSync(path.join(dir, 'secreto.json'), '{"no":"debe verse"}');
  for (const p of ['/mis-alertas/..%2fsecreto.json', '/mis-alertas/%2e%2e/secreto.json', '/mis-alertas/..%5csecreto.json']) {
    const res = await fetch(`${base}${p}`);
    assert.ok(res.status >= 400, `${p} respondió ${res.status}`);
    assert.doesNotMatch(await res.text(), /debe verse/);
  }
});

test('frases, volumen y encendido desde el panel: se guardan y la página abierta los recibe', async () => {
  const page = await connectSocket(base); // la página de alertas no lleva clave
  try {
    panel.received.length = 0;
    panel.emit('updateMisAlertas', {
      textos: { seguidor: 'nueva frase', volumen: 0.4, inventada: 'no', rosas: 'x'.repeat(500) },
      apagadas: { suscriptor: true, desconocido: true },
    });
    await sleep(80);
    assert.ok(panel.got('aviso').some((a) => a.message === 'Guardado'), 'el panel ve «Guardado»');
    const [cfg] = page.got('misAlertasConfig').slice(-1);
    assert.equal(cfg.textos.seguidor, 'nueva frase');
    assert.equal(cfg.textos.volumen, 0.4);
    assert.equal(cfg.textos.inventada, undefined, 'una frase que no existe no se agrega');
    assert.equal(cfg.textos.rosas.length, 200, 'las frases se recortan a 200 letras');
    assert.equal(cfg.apagadas.suscriptor, true);
    assert.equal(cfg.apagadas.desconocido, undefined);

    panel.emit('updateMisAlertas', { textos: { volumen: 5 } });
    await sleep(60);
    assert.equal(page.got('misAlertasConfig').at(-1).textos.volumen, 1, 'el volumen va de 0 a 1');

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'misAlertas.json'), 'utf8'));
    assert.equal(saved.textos.seguidor, 'nueva frase');
    assert.match(await (await fetch(`${base}/mis-alertas/textos.js`)).text(), /nueva frase/);
  } finally {
    page.close();
  }
});

test('la página con el script de StreamSync: tipo apagado no sale; frase y volumen nuevos sí', async () => {
  const page = createFakePage();
  page.run(await (await fetch(`${base}/mis-alertas/textos.js`)).text(), 'textos.js');
  page.run(fs.readFileSync(path.join(src, 'alertas.js'), 'utf8'), 'alertas.js');
  page.run(await (await fetch(`${base}/mis-alertas/_streamsync/puente.js`)).text(), 'puente.js');
  const escena = page.byId.escena;
  const textos = () => escena.children.map((c) => c.children.map((x) => x.textContent).join(' '));

  page.socket.emit('subscribe', { uniqueId: 'ana' });
  page.advance(1000);
  assert.deepEqual(textos(), [], 'la suscripción está apagada');

  page.socket.emit('follow', { uniqueId: 'beto' });
  page.advance(1000);
  assert.deepEqual(textos(), ['beto nueva frase']);
  assert.equal(page.audios.find((a) => a.src === 'seguidor.mp3').volume, 1, 'volumen del último cambio (5 → 1)');

  // Un cambio desde el panel llega a la página abierta y vale para la próxima.
  page.socket.emit('misAlertasConfig', { encendido: true, textos: { seguidor: 'otra frase', volumen: 0.3 }, apagadas: {} });
  page.advance(7000);
  page.socket.emit('follow', { uniqueId: 'carla' });
  page.advance(1000);
  assert.deepEqual(textos(), ['carla otra frase']);
  assert.equal(page.audios.find((a) => a.src === 'seguidor.mp3').volume, 0.3);

  // Todo apagado: no sale nada.
  page.socket.emit('misAlertasConfig', { encendido: false, textos: {}, apagadas: {} });
  page.advance(7000);
  page.socket.emit('follow', { uniqueId: 'dani' });
  page.advance(1000);
  assert.deepEqual(textos(), []);
});

test('volver a importar guarda copia de lo anterior y respeta lo cambiado en el panel', async () => {
  fs.writeFileSync(path.join(src, 'nuevo.webm'), 'otro-video');
  const res = await panel.emitWithAck('importarMisAlertas', { carpeta: src });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(fs.existsSync(path.join(dir, 'mis-alertas', 'nuevo.webm')));
  assert.equal(res.config.textos.seguidor, 'nueva frase', 'sigue la frase del panel (no la de textos.js)');
  const copias = path.join(dir, 'copias', 'mis-alertas');
  assert.ok(fs.existsSync(copias) && fs.readdirSync(copias).length >= 1, 'quedó copia de la versión anterior');
});
