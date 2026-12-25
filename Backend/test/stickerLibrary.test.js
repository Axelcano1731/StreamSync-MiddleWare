// Tarea 2.3: biblioteca de stickers.
// - Cada sticker que llega del LIVE queda guardado (con su imagen en el
//   equipo), para ponerle sonido aunque no esté en vivo.
// - Un sticker nuevo sin sonido avisa en pantalla, una sola vez aunque lleguen
//   muchos, y queda marcado como «nuevo» hasta que se mira la lista.
// - Borrar el sonido de un sticker no borra la imagen guardada.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { useTempDataDir, createFakeIo, flush, sleep } from './helpers/setup.js';
import { createFakeLive, nextMsgId } from './helpers/fakeTikTok.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-panel-prueba-0123456789';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('imagen-de-prueba')]);
const SOUND = 'data:audio/mpeg;base64,' + Buffer.from('sonido-de-prueba').toString('base64');

let dir;
let base;
let live;
let io;
let server;
let library;
let stickers;
let storage;
const downloads = [];

const stickerNotices = () => storage.getNotices().filter((n) => n.id === 'stickers-nuevos');
const find = (key) => library.getStickerLibrary().find((s) => s.key === key);

before(async () => {
  dir = useTempDataDir();
  server = await import('../Server.js');
  library = await import('../services/stickerLibrary.js');
  stickers = await import('../services/stickerSoundService.js');
  storage = await import('../config/storage.js');
  const tiktokService = await import('../services/tiktokService.js');
  const controller = await import('../controllers/tiktokController.js');

  // Nada sale a internet: la «descarga» de la imagen es simulada.
  library._setDownloaderForTests(async (url) => {
    downloads.push(url);
    if (url.includes('falla')) throw new Error('sin internet');
    if (url.includes('pagina')) return { buffer: Buffer.from('<html>no soy una imagen</html>'), mime: 'image/png' };
    return { buffer: PNG, mime: 'image/png' };
  });

  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;

  io = createFakeIo();
  live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  await flush();
});

after(async () => {
  await server.stopBackendServer();
});

test('un sticker del chat queda guardado con su imagen en el equipo', async () => {
  live.sticker('ana', '7001');
  await library._whenIdleForTests();

  const entry = find('7001');
  assert.ok(entry, 'el sticker debe estar en la biblioteca');
  assert.equal(entry.count, 1);
  assert.equal(entry.nuevo, true);
  assert.equal(entry.hasSound, false);
  assert.equal(entry.remoteImage, 'https://example.invalid/7001.png');
  assert.match(entry.image, /^\/media\/stickers-lib\/[0-9a-f]+\.png$/);
  const file = path.join(dir, entry.image.replace(/^\//, ''));
  assert.deepEqual(fs.readFileSync(file), PNG, 'la imagen guardada es la misma');
});

test('el mismo sticker varias veces es una sola entrada y la imagen se baja una vez', async () => {
  const before = downloads.length;
  live.sticker('beto', '7001');
  live.sticker('carla', '7001');
  await library._whenIdleForTests();
  assert.equal(find('7001').count, 3);
  assert.equal(downloads.length, before, 'no se vuelve a bajar la imagen');
  assert.equal(library.getStickerLibrary().filter((s) => s.key === '7001').length, 1);
});

test('también se guardan los stickers que llegan por el evento EMOTE', async () => {
  live.current().emit('emote', {
    user: { uniqueId: 'dani', nickname: 'dani' },
    emote: { emoteId: '7002', image: { url_list: ['https://example.invalid/7002.png'] } },
    common: { msgId: nextMsgId() },
  });
  await library._whenIdleForTests();
  const entry = find('7002');
  assert.ok(entry, 'el sticker del evento EMOTE también queda');
  assert.match(entry.image, /^\/media\/stickers-lib\//);
});

test('stickers nuevos sin sonido: un solo aviso en pantalla, con la cuenta', async () => {
  live.sticker('eva', '7003');
  live.sticker('eva', '7004');
  await library._whenIdleForTests();
  const notices = stickerNotices();
  assert.equal(notices.length, 1, 'los avisos se juntan en uno');
  assert.match(notices[0].message, /4 stickers nuevos sin sonido/);
  assert.equal(library.countNewWithoutSound(), 4);
});

test('un sticker nuevo que ya tiene sonido no avisa', async () => {
  stickers.setStickerSound('7005', { fileName: 'pedo.mp3', soundData: SOUND, volume: 0.5, type: 'emote' });
  const before = stickerNotices()[0];
  live.sticker('fer', '7005');
  await library._whenIdleForTests();
  assert.ok(find('7005'), 'igual queda en la biblioteca');
  assert.equal(find('7005').hasSound, true);
  assert.deepEqual(stickerNotices()[0], before, 'no hay aviso nuevo');
  assert.equal(library.countNewWithoutSound(), 4);
});

test('si la imagen no se puede bajar, se guarda la dirección y nada se cae', async () => {
  live.sticker('gabi', 'falla-1');
  live.sticker('gabi', 'pagina-1');
  await library._whenIdleForTests();
  assert.equal(find('falla-1').image, 'https://example.invalid/falla-1.png');
  assert.equal(find('pagina-1').image, 'https://example.invalid/pagina-1.png', 'lo que no es imagen no se guarda');
  const libDir = path.join(dir, 'media', 'stickers-lib');
  for (const name of fs.readdirSync(libDir)) {
    assert.deepEqual(fs.readFileSync(path.join(libDir, name)), PNG, `${name} debe ser una imagen de verdad`);
  }
});

test('la biblioteca sigue ahí al cerrar y abrir StreamSync', async () => {
  library.flushStickerLibrary();
  const onDisk = JSON.parse(fs.readFileSync(path.join(dir, 'stickerLibrary.json'), 'utf8'));
  assert.ok(onDisk.stickers['7001'], 'está en el archivo');
  library._reloadForTests();
  const entry = find('7001');
  assert.equal(entry.count, 3);
  assert.equal(entry.nuevo, true);
  assert.match(entry.image, /^\/media\/stickers-lib\//);
});

test('el panel ve la biblioteca sin clave, pero marcarla como vista pide la clave', async () => {
  const list = await (await fetch(`${base}/api/sticker-sounds/library`)).json();
  assert.ok(Array.isArray(list.stickers));
  assert.ok(list.stickers.some((s) => s.key === '7001'));
  assert.equal(list.nuevosSinSonido, library.countNewWithoutSound());

  const sinClave = await fetch(`${base}/api/sticker-sounds/library/seen`, { method: 'POST' });
  assert.equal(sinClave.status, 403);
  assert.ok(library.countNewWithoutSound() > 0);

  const panel = await connectSocket(base, { auth: { key: KEY } });
  try {
    const res = await fetch(`${base}/api/sticker-sounds/library/seen`, {
      method: 'POST',
      headers: { 'X-StreamSync-Key': KEY },
    });
    assert.equal(res.status, 200);
    assert.equal(library.countNewWithoutSound(), 0);
    await sleep(50);
    const updates = panel.got('stickerLibrary');
    assert.ok(updates.length > 0, 'el panel recibe el cambio');
    assert.equal(updates[updates.length - 1].nuevosSinSonido, 0);
  } finally {
    panel.close();
  }
});

test('un sticker ya visto que vuelve no cuenta como nuevo', async () => {
  live.sticker('hugo', '7001');
  await library._whenIdleForTests();
  assert.equal(find('7001').nuevo, false);
  assert.equal(library.countNewWithoutSound(), 0);
});

test('borrar el sonido de un sticker no borra la imagen de la biblioteca', async () => {
  const image = find('7001').image;
  const file = path.join(dir, image.replace(/^\//, ''));
  stickers.setStickerSound('7001', { fileName: 'risa.mp3', soundData: SOUND, giftImage: image, type: 'emote' });
  stickers.deleteStickerSound('7001');
  assert.ok(fs.existsSync(file), 'la imagen del sticker sigue guardada');
  // El audio sí se borra: ya nadie lo usa.
  assert.equal(fs.readdirSync(path.join(dir, 'media', 'stickers')).length, 1, 'queda solo el audio de 7005');
});

test('si hay demasiados, se olvidan los más viejos sin sonido (nunca uno con sonido)', async () => {
  library._setLimitForTests(3);
  try {
    stickers.setStickerSound('8000', { fileName: 'a.mp3', soundData: SOUND, type: 'emote' });
    for (const id of ['8000', '8001', '8002', '8003', '8004']) {
      live.sticker('ivan', id);
      await sleep(5);
    }
    await library._whenIdleForTests();
    const keys = library.getStickerLibrary().map((s) => s.key);
    assert.ok(keys.length <= 3, `quedan ${keys.length}`);
    assert.ok(keys.includes('8000'), 'el que tiene sonido se queda');
    assert.ok(keys.includes('8004'), 'el más reciente se queda');
    assert.ok(!keys.includes('7002'), 'los viejos sin sonido se olvidan');
  } finally {
    library._setLimitForTests(null);
  }
});
