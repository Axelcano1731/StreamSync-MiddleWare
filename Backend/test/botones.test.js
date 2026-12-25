// Tarea 2.6: botones para el celular / Stream Deck.
// Direcciones locales con clave: callar la voz, saltar alerta, pausar
// alertas, tocar un sonido y marcar momento.
// - Sin la clave (o con una mala) no hacen nada.
// - La clave no cambia al reiniciar, se puede cambiar desde el panel y solo
//   el panel (con su propia clave) puede verla.
// - La clave nunca sale en los mensajes del programa.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDataDir, flush, sleep } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-panel-prueba-0123456789';
const SOUND = 'data:audio/mpeg;base64,' + Buffer.from('sonido-de-prueba').toString('base64');

let dir;
let base;
let io;
let server;
let panel;
let clave;
let recorder;
let controller;
let tiktokService;

const call = (accion, query = '') => fetch(`${base}/control/${accion}?clave=${encodeURIComponent(clave)}${query}`);
async function waitFor(socket, event, n = 1, ms = 2000) {
  const end = Date.now() + ms;
  while (Date.now() < end && socket.got(event).length < n) await sleep(10);
  return socket.got(event);
}

before(async () => {
  dir = useTempDataDir();
  server = await import('../Server.js');
  recorder = await import('../services/liveRecorder.js');
  controller = await import('../controllers/tiktokController.js');
  tiktokService = await import('../services/tiktokService.js');
  const stickers = await import('../services/stickerSoundService.js');
  stickers.setStickerSound('7651995756632574741', { fileName: 'pedo.mp3', soundData: SOUND, volume: 0.5, label: 'Sticker de chat #1', type: 'emote', cooldownSec: 30 });
  stickers.setStickerSound('Rose', { fileName: 'Aplausos fuertes.mp3', soundData: SOUND, volume: 0.9, label: 'Rose', type: 'gift' });

  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;
  io = started.io;
  panel = await connectSocket(base, { auth: { key: KEY } });
  const info = await panel.emitWithAck('verBotones');
  assert.equal(info.ok, true, JSON.stringify(info));
  clave = info.clave;
});

after(async () => {
  panel?.close();
  await server.stopBackendServer();
});

test('el panel ve la clave y las direcciones listas para copiar', async () => {
  const info = await panel.emitWithAck('verBotones');
  assert.ok(typeof info.clave === 'string' && info.clave.length >= 20, 'clave larga');
  const ids = info.acciones.map((a) => a.id);
  for (const id of ['callar-voz', 'saltar-alerta', 'pausar-alertas', 'sonido', 'momento']) assert.ok(ids.includes(id), id);
  const callar = info.acciones.find((a) => a.id === 'callar-voz');
  assert.match(callar.url, /^http:\/\/127\.0\.0\.1:\d+\/control\/callar-voz\?clave=/);
  // Un botón por sonido.
  assert.ok(info.sonidos.some((s) => s.nombre === 'Rose' && /\/control\/sonido\?clave=.+&nombre=Rose$/.test(s.url)));
});

test('una conexión sin la clave del panel no puede ver la clave de los botones', async () => {
  const listener = await connectSocket(base);
  try {
    const res = await listener.emitWithAck('verBotones');
    assert.equal(res.ok, false);
    assert.equal(res.clave, undefined);
  } finally {
    listener.close();
  }
});

test('sin clave o con una clave mala no hace nada', async () => {
  panel.received.length = 0;
  const sinClave = await fetch(`${base}/control/callar-voz`);
  assert.equal(sinClave.status, 403);
  const mala = await fetch(`${base}/control/callar-voz?clave=${'x'.repeat(clave.length)}`);
  assert.equal(mala.status, 403);
  assert.match(await mala.text(), /clave/i);
  await sleep(50);
  assert.equal(panel.got('controlVoz').length, 0);
});

test('callar la voz', async () => {
  panel.received.length = 0;
  const res = await call('callar-voz');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /voz/i);
  const [orden] = await waitFor(panel, 'controlVoz');
  assert.equal(orden.accion, 'callar');
});

test('saltar alerta: llega a las páginas de alertas', async () => {
  const overlay = await connectSocket(base, { namespace: '/overlay' });
  try {
    panel.received.length = 0;
    const res = await call('saltar-alerta');
    assert.equal(res.status, 200);
    const [orden] = await waitFor(panel, 'alertControl');
    assert.equal(orden.accion, 'saltar');
    // Al conectarse, la página recibe primero el estado (pausa o no).
    const enOverlay = (await waitFor(overlay, 'alertControl', 2)).find((c) => c.accion === 'saltar');
    assert.ok(enOverlay, 'la página de alertas recibe «saltar»');
  } finally {
    overlay.close();
  }
});

test('pausar alertas: cada toque cambia, y también se puede decir cuál', async () => {
  panel.received.length = 0;
  await call('pausar-alertas');
  let estados = await waitFor(panel, 'alertControl', 1);
  assert.equal(estados.at(-1).pausadas, true);
  await call('pausar-alertas');
  estados = await waitFor(panel, 'alertControl', 2);
  assert.equal(estados.at(-1).pausadas, false);
  const res = await call('pausar-alertas', '&estado=pausar');
  assert.match(await res.text(), /pausa/i);
  estados = await waitFor(panel, 'alertControl', 3);
  assert.equal(estados.at(-1).pausadas, true);

  // Una página de alertas que se abre ahora sabe que están en pausa.
  const late = await connectSocket(base, { namespace: '/overlay' });
  try {
    const [estado] = await waitFor(late, 'alertControl');
    assert.equal(estado.pausadas, true);
  } finally {
    late.close();
  }
  await call('pausar-alertas', '&estado=seguir');
  estados = await waitFor(panel, 'alertControl', 4);
  assert.equal(estados.at(-1).pausadas, false);
});

test('desde el panel también se salta y se pausa (sin la clave de los botones)', async () => {
  panel.received.length = 0;
  let res = await panel.emitWithAck('controlAlertas', { accion: 'pausar' });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.pausadas, true);
  res = await panel.emitWithAck('controlAlertas', { accion: 'saltar' });
  assert.equal(res.ok, true);
  res = await panel.emitWithAck('controlAlertas', { accion: 'seguir' });
  assert.equal(res.pausadas, false);
  const recibidas = (await waitFor(panel, 'alertControl', 3)).map((c) => c.accion);
  assert.deepEqual(recibidas, ['pausar', 'saltar', 'seguir']);
  res = await panel.emitWithAck('controlAlertas', { accion: 'callar-voz' });
  assert.equal(res.ok, false, 'solo saltar, pausar y seguir');

  // Una página (sin la clave del panel) no puede.
  const pagina = await connectSocket(base);
  try {
    res = await pagina.emitWithAck('controlAlertas', { accion: 'pausar' });
    assert.equal(res.ok, false);
  } finally {
    pagina.close();
  }
});

test('tocar un sonido: por nombre del archivo o del sticker, sin esperar el cooldown', async () => {
  panel.received.length = 0;
  let res = await call('sonido', '&nombre=pedo');
  assert.equal(res.status, 200);
  let [sonido] = await waitFor(panel, 'stickerSound');
  assert.equal(sonido.giftName, '7651995756632574741');
  assert.ok(sonido.soundData.startsWith('/media/stickers/'));
  assert.equal(sonido.manual, true, 'el panel lo toca aunque esté en cooldown');

  panel.received.length = 0;
  res = await call('sonido', '&nombre=aplausos%20fuertes');
  assert.equal(res.status, 200);
  [sonido] = await waitFor(panel, 'stickerSound');
  assert.equal(sonido.giftName, 'Rose');

  res = await call('sonido', '&nombre=no-existe');
  assert.equal(res.status, 404);
  assert.match(await res.text(), /no encontr/i);
});

test('marcar momento sin LIVE de TikTok: queda en momentos-sin-live.csv', async () => {
  const res = await call('momento');
  assert.equal(res.status, 200);
  const file = path.join(recorder.getLivesDir(), 'momentos-sin-live.csv');
  assert.ok(fs.existsSync(file));
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.startsWith('\uFEFF'), 'con BOM para Excel');
  assert.equal(text.trim().split(/\r\n/).length, 2, 'encabezado + 1 momento');
});

test('marcar momento en un LIVE: queda con el minuto del LIVE', async () => {
  const live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  await flush();
  const res = await call('momento', '&nota=jugada%20épica');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /minuto 0/);
  recorder.flushLiveRecord();
  const lives = recorder.getLivesDir();
  const folder = fs.readdirSync(lives).find((f) => f.includes('@prueba'));
  const momentos = fs.readFileSync(path.join(lives, folder, 'momentos.csv'), 'utf8');
  assert.match(momentos, /jugada épica/);
  const eventos = fs.readFileSync(path.join(lives, folder, 'eventos.csv'), 'utf8');
  assert.match(eventos, /;momento;/);
  controller.disconnectFromTikTok();
});

test('la clave se puede cambiar; la vieja deja de servir', async () => {
  const vieja = clave;
  const res = await panel.emitWithAck('cambiarClaveBotones');
  assert.equal(res.ok, true);
  assert.notEqual(res.clave, vieja);
  assert.equal((await fetch(`${base}/control/callar-voz?clave=${encodeURIComponent(vieja)}`)).status, 403);
  clave = res.clave;
  assert.equal((await call('callar-voz')).status, 200);
  // Queda guardada (sigue igual al reiniciar).
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'botones.json'), 'utf8'));
  assert.equal(saved.clave, clave);
});

test('la clave nunca sale en los mensajes del programa', async () => {
  const lines = [];
  const original = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const m of Object.keys(original)) console[m] = (...a) => lines.push(a.join(' '));
  try {
    await call('callar-voz');
    await call('saltar-alerta');
    await call('sonido', '&nombre=pedo');
    await call('momento');
    await fetch(`${base}/control/no-existe?clave=${encodeURIComponent(clave)}`);
    await fetch(`${base}/control/callar-voz?clave=mala`);
    await sleep(50);
  } finally {
    Object.assign(console, original);
  }
  assert.ok(!lines.some((l) => l.includes(clave)), 'la clave apareció en un mensaje');
});
