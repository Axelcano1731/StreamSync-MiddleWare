// Tarea 4.3: tiktok-live-connector 2.6.
// La librería ahora entrega los datos con los nombres de TikTok
// (user.displayId, content, count, total como texto, gift...). Lo que sale
// hacia la página de alertas y el panel debe seguir igual: los mismos nombres
// de siempre y los números como números.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, createFakeIo, sleep } from './helpers/setup.js';
import { createFakeLive, GALAXY, ROSE } from './helpers/fakeTikTok.js';

let io;
let controller;
let tiktokService;
let live;

before(async () => {
  useTempDataDir();
  tiktokService = await import('../services/tiktokService.js');
  controller = await import('../controllers/tiktokController.js');
  const engine = await import('../services/eventEngine.js');
  io = createFakeIo();
  engine.initEngine(io);
  controller._setTimingForTests({ waitMs: 40, baseDelayMs: 5, maxDelayMs: 30 });
});

let room = 1;
beforeEach(async () => {
  controller.disconnectFromTikTok();
  live = createFakeLive({ roomId: String(7450000000000026000n + BigInt(room++)) });
  tiktokService.setConnectionFactory(live.factory);
  controller.connectToTikTok('axelgp', io);
  for (let i = 0; i < 300 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
  assert.equal(io.sent('status').at(-1)?.status, 'online');
  io.clear();
});

after(() => controller.disconnectFromTikTok());

const ultimo = (evento) => io.sent(evento).at(-1);

test('los datos de 2.6 llegan con la forma nueva (prueba de la prueba)', () => {
  const like = live.like('ana', 15);
  assert.equal(like.user.displayId, 'ana');
  assert.equal(like.user.uniqueId, undefined);
  assert.equal(like.count, 15);
  assert.equal(like.total, '15', 'el total llega como texto');
  const regalo = live.gift('ana', ROSE);
  assert.equal(regalo.giftId, '5655', 'el id del regalo llega como texto');
  assert.equal(regalo.giftDetails, undefined);
  assert.equal(regalo.gift.name, 'Rose');
});

test('comentario: usuario, texto y foto como siempre', async () => {
  live.chat('ana', 'hola a todos');
  await sleep(5);
  const chat = ultimo('chat');
  assert.equal(chat.uniqueId, 'ana');
  assert.equal(chat.comment, 'hola a todos');
  assert.equal(chat.profilePic, 'https://example.invalid/ana.jpg');
});

test('sticker del chat: id e imagen', async () => {
  live.sticker('beto', '7000000000000000123');
  await sleep(5);
  const emote = ultimo('emote');
  assert.equal(emote.uniqueId, 'beto');
  assert.equal(emote.emoteId, '7000000000000000123');
  assert.equal(emote.emoteImage, 'https://example.invalid/7000000000000000123.png');
});

test('likes: números, no texto (si no, "10" + 5 = "105")', async () => {
  live.like('carla', 15);
  await sleep(5);
  const like = ultimo('like');
  assert.equal(like.uniqueId, 'carla');
  assert.equal(like.likeCount, 15);
  assert.equal(like.totalLikeCount, 15);
  assert.equal(typeof like.totalLikeCount, 'number');
});

test('regalo: los campos de la página de alertas, con el id como número', async () => {
  live.gift('dani', GALAXY);
  await sleep(5);
  const regalo = ultimo('gift');
  assert.equal(regalo.uniqueId, 'dani');
  assert.equal(regalo.giftId, 11046);
  assert.equal(regalo.giftName, 'Galaxy');
  assert.equal(regalo.repeatCount, 1);
  assert.equal(regalo.diamondCount, 1000);
  assert.equal(regalo.repeatEnd, 1);
  assert.equal(regalo.profilePic, 'https://example.invalid/dani.jpg');
});

test('regalo en combo: solo cuenta el último paso, con su total', async () => {
  for (let n = 1; n <= 5; n++) live.gift('eva', ROSE, { combo: true, groupId: '4242', repeatCount: n, repeatEnd: n === 5 ? 1 : 0 });
  await sleep(5);
  const regalos = io.sent('gift');
  assert.equal(regalos.length, 1);
  assert.equal(regalos[0].repeatCount, 5);
  assert.equal(regalos[0].isStreak, true);
});

test('seguir, compartir y entrar: con el usuario', async () => {
  live.follow('fer');
  live.share('gabi');
  live.member('hugo');
  await sleep(5);
  assert.equal(ultimo('follow').uniqueId, 'fer');
  assert.equal(ultimo('share').uniqueId, 'gabi');
  assert.equal(ultimo('memberJoin').uniqueId, 'hugo');
});

test('espectadores: número', async () => {
  live.viewers(321);
  await sleep(5);
  assert.equal(ultimo('roomUser').viewerCount, 321);
});

test('todo lo que sale se puede mandar por Socket.IO (sin BigInt)', async () => {
  live.chat('ivan', 'hola');
  live.sticker('ivan', '99');
  live.like('ivan', 3);
  live.gift('ivan', ROSE);
  live.follow('ivan');
  live.share('ivan');
  live.member('ivan');
  live.viewers(10);
  await sleep(5);
  assert.ok(io.emitted.length > 8);
  for (const { event, data } of io.emitted) {
    assert.doesNotThrow(() => JSON.stringify(data), `el evento ${event} se puede mandar`);
  }
});
