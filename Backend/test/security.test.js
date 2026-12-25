// Tarea 1.6: cerrar la puerta.
// - Solo responde en este equipo (localhost / 127.0.0.1), no en la red.
// - En la versión instalada no existen las rutas /test/...
// - Conexiones que solo escuchan (overlays) y que mandan (panel): para mandar
//   hace falta la clave que crea la app al abrir, o venir de las páginas del
//   propio servidor.
// - La ruta de Java solo puede ser el programa java.exe.
// - cors() limitado y la página de respuesta de Spotify escapa los textos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import http from 'http';
import { useTempDataDir, sleep } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-de-prueba-1234567890';
let server;
let port;
let base;
let config;

before(async () => {
  useTempDataDir();
  server = await import('../Server.js');
  config = await import('../config/alertConfig.js');
  const started = await server.startBackendServer({
    port: 0,
    autoConnect: false,
    controlKey: KEY,
    testRoutes: false, // como en la versión instalada
    trustDevOrigins: false,
  });
  port = started.server.address().port;
  base = `http://127.0.0.1:${port}`;
});

after(async () => {
  await server.stopBackendServer();
});

// Petición HTTP con cabeceras a elección (Host, Origin...).
function request(path, { method = 'GET', headers = {}, body, host = '127.0.0.1' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path, method, headers, timeout: 3000 }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    if (body !== undefined) req.end(typeof body === 'string' ? body : JSON.stringify(body));
    else req.end();
  });
}

const json = { 'Content-Type': 'application/json' };

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal) return a.address;
    }
  }
  return null;
}

test('responde en 127.0.0.1 y en localhost', async () => {
  const a = await request('/overlay/index.html');
  assert.equal(a.status, 200);
  const b = await request('/overlay/index.html', { host: 'localhost', headers: { Host: `localhost:${port}` } });
  assert.equal(b.status, 200);
});

test('no responde desde otro equipo de la red', async (t) => {
  const ip = lanAddress();
  if (!ip) return t.skip('este equipo no tiene dirección de red');
  await assert.rejects(request('/overlay/index.html', { host: ip }), /ECONNREFUSED|EADDRNOTAVAIL|timeout|ECONNRESET/);
});

test('una página de otro sitio que se hace pasar por localhost (Host falso) no entra', async () => {
  const r = await request('/api/alert-media', { headers: { Host: `ataque.example:${port}` } });
  assert.equal(r.status, 403);
});

test('la versión instalada no tiene rutas /test/...', async () => {
  const r = await request('/test/gift?d=1000');
  assert.equal(r.status, 404);
});

test('sin clave se puede leer pero no cambiar (HTTP)', async () => {
  const read = await request('/api/sticker-sounds');
  assert.equal(read.status, 200);
  const write = await request('/api/sticker-sounds', {
    method: 'POST',
    headers: json,
    body: { giftName: 'Rose', soundData: 'data:audio/mpeg;base64,AAAA' },
  });
  assert.equal(write.status, 403);
  const list = JSON.parse((await request('/api/sticker-sounds')).body);
  assert.equal(list.Rose, undefined, 'no se guardó nada');
});

test('con la clave, o desde las páginas del propio servidor, sí se puede cambiar', async () => {
  const withKey = await request('/api/sticker-sounds/Rose', {
    method: 'PATCH',
    headers: { ...json, 'X-StreamSync-Key': KEY },
    body: { volume: 0.4 },
  });
  assert.notEqual(withKey.status, 403);
  const own = await request('/api/tts/voices', { headers: { Origin: base } });
  assert.equal(own.status, 200);
  const ownWrite = await request('/api/game-actions', {
    method: 'PATCH',
    headers: { ...json, Origin: base },
    body: {},
  });
  assert.notEqual(ownWrite.status, 403);
});

test('cors() limitado: otro sitio web no puede leer ni mandar', async () => {
  const read = await request('/api/sticker-sounds', { headers: { Origin: 'https://ataque.example' } });
  assert.equal(read.status, 403);
  assert.equal(read.headers['access-control-allow-origin'], undefined);
  const preflight = await request('/api/sticker-sounds', {
    method: 'OPTIONS',
    headers: { Origin: 'https://ataque.example', 'Access-Control-Request-Method': 'POST' },
  });
  assert.notEqual(preflight.headers['access-control-allow-origin'], '*');
  assert.notEqual(preflight.headers['access-control-allow-origin'], 'https://ataque.example');
});

test('Socket.IO sin clave: escucha, pero no cambia nada', async () => {
  const listener = await connectSocket(base);
  const commander = await connectSocket(base, { auth: { key: KEY } });
  try {
    const before = await listener.emitWithAck('getAlertConfig');
    assert.equal(typeof before, 'object', 'puede leer');

    const denied = await listener.emitWithAck('updateTikTokSettings', { username: 'intruso' });
    assert.equal(denied.ok, false);
    assert.match(denied.error, /solo puede ver/);
    listener.emit('updateAlertConfig', { section: 'tts', config: { enabled: false } });
    await sleep(50);
    assert.equal(config.getConfig().tts.enabled, true, 'no cambió');
    assert.notEqual(config.getConfig().tiktok.username, 'intruso');

    // Con clave sí, y quien solo escucha recibe el cambio.
    commander.emit('updateAlertConfig', { section: 'tts', config: { volume: 0.5 } });
    await sleep(50);
    assert.equal(config.getConfig().tts.volume, 0.5);
    assert.ok(listener.got('alertConfig').length >= 1, 'el que escucha recibió el cambio');
  } finally {
    listener.close();
    commander.close();
  }
});

test('Socket.IO desde las páginas del propio servidor (overlays) puede mandar', async () => {
  const overlay = await connectSocket(base, { origin: base });
  try {
    const res = await overlay.emitWithAck('updateTikTokSettings', { autoConnect: true });
    assert.equal(res.ok, true);
  } finally {
    overlay.close();
  }
});

test('Socket.IO desde otro sitio web: rechazado, y se avisa en pantalla', async () => {
  const storage = await import('../config/storage.js');
  await assert.rejects(connectSocket(base, { origin: 'https://ataque.example' }), /rechazada|cerrada/);
  assert.ok(storage.getNotices().some((n) => n.level === 'warn' && n.message.includes('https://ataque.example')));
});

test('la página de alertas como archivo local de Streamlabs/OBS (http://absolute) escucha, pero no manda', async () => {
  // Así llega tiktok-juego.html cargado como "archivo local" en Streamlabs.
  const page = await connectSocket(base, { origin: 'http://absolute' });
  const fromFile = await connectSocket(base, { origin: 'null' });
  const commander = await connectSocket(base, { auth: { key: KEY } });
  try {
    const cfg = await page.emitWithAck('getAlertConfig');
    assert.equal(typeof cfg, 'object');
    const denied = await page.emitWithAck('updateTikTokSettings', { autoConnect: false });
    assert.equal(denied.ok, false);
    // Recibe las alertas (aquí, el botón «Probar» de Alertas).
    commander.emit('previewAlertMedia', { type: 'follow' });
    await sleep(80);
    assert.ok(page.got('alertMedia').length + fromFile.got('alertMedia').length >= 2, 'recibió alertMedia');
  } finally {
    page.close();
    fromFile.close();
    commander.close();
  }
});

test('una página abierta como archivo con origen file:// escucha igual que "null", pero no manda', async () => {
  // Electron y algunos navegadores mandan Origin: file:// (sin nada después).
  const access = await import('../services/access.js');
  for (const origin of ['null', 'file://', 'FILE://', 'file:///', 'http://absolute', 'http://absolute/']) {
    assert.equal(access.isLocalFileOrigin(origin), true, origin);
    assert.equal(access.canListen(origin), true, origin);
  }
  for (const origin of ['file:', 'file:/', 'nullx', 'https://ataque.example']) {
    assert.equal(access.isLocalFileOrigin(origin), false, origin);
  }
  // Por HTTP: puede leer, no cambiar.
  const read = await request('/api/sticker-sounds', { headers: { Origin: 'file://' } });
  assert.equal(read.status, 200);
  const write = await request('/api/sticker-sounds', {
    method: 'POST',
    headers: { ...json, Origin: 'file://' },
    body: { giftName: 'Rose', soundData: 'data:audio/mpeg;base64,AAAA' },
  });
  assert.equal(write.status, 403);
  // Por Socket.IO: recibe las alertas, pero no cambia ajustes.
  const page = await connectSocket(base, { origin: 'file://' });
  const commander = await connectSocket(base, { auth: { key: KEY } });
  try {
    const denied = await page.emitWithAck('updateTikTokSettings', { autoConnect: false });
    assert.equal(denied.ok, false);
    commander.emit('previewAlertMedia', { type: 'follow' });
    await sleep(80);
    assert.ok(page.got('alertMedia').length >= 1, 'recibió alertMedia');
  } finally {
    page.close();
    commander.close();
  }
});

test('la ruta de Java solo puede ser java.exe (no cualquier programa)', async () => {
  const commander = await connectSocket(base, { auth: { key: KEY } });
  try {
    // Un programa inofensivo y sin ventana (por si algún día se ejecutara).
    const calc = 'C:\\Windows\\System32\\whoami.exe';
    const res = await commander.emitWithAck('updateMinecraftConfig', { javaPath: calc });
    assert.equal(res.ok, false);
    assert.match(res.error, /Java/);
    assert.notEqual(config.getConfig().minecraft.javaPath, calc);

    const check = await commander.emitWithAck('validateMinecraftConfig', { javaPath: calc });
    assert.equal(check.result?.checks?.javaOk ?? false, false);
    assert.ok(check.result.issues.some((i) => /java/i.test(i)));
  } finally {
    commander.close();
  }
});

test('la página de respuesta de Spotify escapa los textos', async () => {
  const r = await request('/api/spotify/callback?error=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
  assert.ok(!r.body.includes('<script>alert(1)</script>'));
  assert.ok(r.body.includes('&lt;script&gt;'));
});
