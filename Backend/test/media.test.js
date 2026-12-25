// Tarea 1.1: cada evento no debe releer los JSON de alertas/entradas, y los
// archivos de imagen/video/sonido deben vivir aparte (el JSON solo lleva la
// dirección /media/...).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';
import { useTempDataDir, createFakeIo, flush } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';

// Un "video" de 8 MB en base64 (formato antiguo) dentro de los ajustes.
const bigVideo = 'data:video/mp4;base64,' + Buffer.alloc(8 * 1024 * 1024, 7).toString('base64');
const smallSound = 'data:audio/mpeg;base64,' + Buffer.from('sonido-de-prueba').toString('base64');

const oldAlertMedia = {
  follow: { video: bigVideo, title: 'Nuevo seguidor', message: '{user} te sigue', enabled: true },
  'gift:11046': { video: bigVideo, giftName: 'Galaxy', title: 'Galaxy', enabled: true },
};
const oldEntrances = {
  superfan1: { user: 'superfan1', video: bigVideo, title: 'Llegó {user}', enabled: true, triggers: { join: true, activity: true } },
  superfan2: { user: 'superfan2', video: bigVideo, title: 'Llegó {user}', enabled: true, triggers: { join: true, activity: true } },
};
const oldStickers = {
  '7651995756632574741': { fileName: 'fart.mp3', soundData: smallSound, volume: 0.5, type: 'emote' },
};

let dir;
let io;
let live;
let mods;

before(async () => {
  dir = useTempDataDir({
    'alertMedia.json': oldAlertMedia,
    'entrances.json': oldEntrances,
    'stickerSounds.json': oldStickers,
  });
  io = createFakeIo();
  const engine = await import('../services/eventEngine.js');
  const alerts = await import('../services/alertMediaService.js');
  const entrances = await import('../services/entranceService.js');
  const stickers = await import('../services/stickerSoundService.js');
  const tiktokService = await import('../services/tiktokService.js');
  const controller = await import('../controllers/tiktokController.js');
  mods = { engine, alerts, entrances, stickers };
  engine.initEngine(io);
  alerts.initAlertMedia(io);
  entrances.initEntrances(io);

  live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  await flush();
});

test('los archivos del formato antiguo pasan a media/ y queda copia del original', () => {
  // Fuerza la primera lectura (la que migra).
  mods.alerts.getAlertMedia();
  mods.entrances.getEntrances();
  mods.stickers.getStickerSounds();

  for (const name of ['alertMedia.json', 'entrances.json', 'stickerSounds.json']) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.ok(!text.includes('data:'), `${name} ya no debe llevar archivos en base64`);
    assert.ok(text.includes('/media/'), `${name} debe llevar direcciones /media/...`);
    const copy = path.join(dir, 'copias', 'antes-de-separar-media', name);
    assert.ok(fs.existsSync(copy), `debe existir la copia del ${name} original`);
    assert.ok(fs.readFileSync(copy, 'utf8').includes('data:'), 'la copia es el original sin tocar');
  }

  // El archivo separado tiene exactamente el mismo contenido.
  const media = JSON.parse(fs.readFileSync(path.join(dir, 'alertMedia.json'), 'utf8'));
  const file = path.join(dir, media.follow.video.replace(/^\//, ''));
  assert.deepEqual(fs.readFileSync(file), Buffer.alloc(8 * 1024 * 1024, 7));
  // Mismo video en dos alertas = un solo archivo.
  assert.equal(media.follow.video, media['gift:11046'].video);
  // Los textos y ajustes siguen iguales.
  assert.equal(media.follow.message, '{user} te sigue');
  assert.equal(media['gift:11046'].giftName, 'Galaxy');
});

test('un evento no relee los archivos de ajustes del disco', () => {
  const realRead = fs.readFileSync;
  const reads = [];
  fs.readFileSync = function (file, ...rest) {
    reads.push(String(file));
    return realRead.call(this, file, ...rest);
  };
  try {
    for (let i = 0; i < 10; i++) {
      live.like(`fan_${i}`, 5);
      live.chat(`fan_${i}`, 'hola');
      live.member(`superfan${(i % 2) + 1}`);
    }
  } finally {
    fs.readFileSync = realRead;
  }
  const settingsReads = reads.filter((f) => /alertMedia|entrances|stickerSounds/.test(f));
  assert.equal(settingsReads.length, 0, `se leyeron ${settingsReads.length} veces los ajustes durante los eventos`);
});

test('cada evento tarda menos de 5 ms', () => {
  const times = [];
  for (let i = 0; i < 50; i++) {
    const t = performance.now();
    live.like(`fan_${i}`, 5);
    times.push(performance.now() - t);
    const t2 = performance.now();
    live.chat(`fan_${i}`, 'hola');
    times.push(performance.now() - t2);
  }
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  assert.ok(avg < 5, `promedio ${avg.toFixed(1)} ms por evento`);
});

test('los mensajes llevan direcciones, no el archivo completo', async () => {
  io.clear();
  mods.alerts.updateAlertMedia('follow', { soundVolume: 0.4 });
  mods.entrances.updateEntrance('superfan1', { title: 'Otro título' });
  live.sticker('fan_1', '7651995756632574741');
  await flush();

  const [alertCfg] = io.sent('alertMediaConfig');
  const [entranceCfg] = io.sent('entranceConfig');
  const [sticker] = io.sent('stickerSound');
  assert.ok(alertCfg && entranceCfg && sticker, 'se emitieron los tres mensajes');
  for (const payload of [alertCfg, entranceCfg, sticker]) {
    assert.ok(!JSON.stringify(payload).includes('data:'), 'sin archivos en base64');
  }
  assert.match(sticker.soundData, /^\/media\/stickers\/.+\.mp3$/);
});

test('mover un volumen no devuelve los sonidos completos', () => {
  const result = mods.stickers.updateStickerSound('7651995756632574741', { volume: 0.3 });
  const size = Buffer.byteLength(JSON.stringify(result));
  assert.ok(size < 10_000, `la respuesta pesa ${size} bytes`);
  assert.equal(result['7651995756632574741'].volume, 0.3);
});

test('un archivo nuevo subido como data URL también se guarda aparte', () => {
  const all = mods.alerts.setAlertMedia('share', { sound: smallSound, title: 'Gracias', enabled: true });
  assert.match(all.share.sound, /^\/media\/alertas\/.+\.mp3$/);
  const file = path.join(dir, all.share.sound.replace(/^\//, ''));
  assert.equal(fs.readFileSync(file, 'utf8'), 'sonido-de-prueba');
});

test('al quitar un archivo que nadie más usa, se borra del disco', () => {
  const all = mods.alerts.getAlertMedia();
  const url = all.share.sound;
  const file = path.join(dir, url.replace(/^\//, ''));
  assert.ok(fs.existsSync(file));
  mods.alerts.deleteAlertMedia('share', 'sound');
  assert.ok(!fs.existsSync(file), 'el archivo sin uso se borró');

  // El video compartido por dos alertas NO se borra al quitarlo de una.
  const shared = mods.alerts.getAlertMedia().follow.video;
  mods.alerts.deleteAlertMedia('follow', 'video');
  assert.ok(fs.existsSync(path.join(dir, shared.replace(/^\//, ''))), 'sigue en uso por la alerta de Galaxy');
});
