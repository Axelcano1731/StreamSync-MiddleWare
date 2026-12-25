// services/simulator.js
//
// Simulador: eventos de mentira para probar alertas, sonidos y voz sin estar
// en vivo (o antes de empezar).
//
// - Cada evento se arma igual que uno de TikTok y entra por el mismo camino
//   (controllers/tiktokController.js → simulateTikTokEvent), así se prueba
//   lo mismo que pasa en un LIVE: página de alertas, videos, voz, sonidos...
// - Todo sale con prueba: true y NO cuenta: ni en estadísticas, ni en metas,
//   ni en el registro del LIVE, ni en la biblioteca de stickers.
// - Los nombres empiezan con «prueba_» para que se note que no son reales.
// - «Detener» corta lo que esté en marcha (lluvia de likes, combo, directo).
import { WebcastEvent } from 'tiktok-live-connector';
import { simulateTikTokEvent, isLiveInProgress } from '../controllers/tiktokController.js';
import { getStickerSounds } from './stickerSoundService.js';
import { getStickerLibrary } from './stickerLibrary.js';

const ROSE = { id: 5655, name: 'Rose', diamonds: 1 };
const GALAXY = { id: 11046, name: 'Galaxy', diamonds: 1000 };
const NAMES = ['ana', 'beto', 'carla', 'dani', 'eva', 'fer', 'gabi', 'hugo', 'ivan', 'juli'];

let speed = 1; // en pruebas va más rápido
let seq = 0;
let lastIo = null;
const runs = new Set(); // simulaciones en marcha: { kind, timers, total, done }
let idleWaiters = [];

// ---- Eventos con la misma forma que los de TikTok ----
// La forma de tiktok-live-connector 2.6 (user.displayId, content, count,
// total como texto, gift...), para que la prueba pase por el mismo camino
// que un LIVE de verdad.

const msgId = () => `sim-${Date.now()}-${++seq}`;
const pickName = () => NAMES[seq % NAMES.length];
const user = (name) => ({ displayId: `prueba_${name}`, nickname: `Prueba ${name}`, avatarThumb: { urlList: [] } });

const build = {
  follow: (name) => [WebcastEvent.FOLLOW, { user: user(name), common: { msgId: msgId() } }],
  share: (name) => [WebcastEvent.SHARE, { user: user(name), common: { msgId: msgId() } }],
  // En 2.6 la suscripción llega como subNotify (no existe "subscribe").
  subscribe: (name) => [WebcastEvent.SUB_NOTIFY, { user: user(name), subMonth: '1', common: { msgId: msgId() } }],
  member: (name) => [WebcastEvent.MEMBER, { user: user(name), action: 1, common: { msgId: msgId() } }],
  like: (name, likeCount) => [WebcastEvent.LIKE, { user: user(name), count: likeCount, total: String(likeCount), common: { msgId: msgId() } }],
  chat: (name, comment) => [
    WebcastEvent.CHAT,
    { user: user(name), content: comment, emotes: [], userIdentity: {}, common: { msgId: msgId() } },
  ],
  sticker: (name, sticker) => [
    WebcastEvent.CHAT,
    {
      user: user(name),
      content: '',
      emotes: [{ emote: { emoteId: sticker.key, image: { urlList: sticker.image ? [sticker.image] : [] } } }],
      userIdentity: {},
      common: { msgId: msgId() },
    },
  ],
  gift: (name, gift, { repeatCount = 1, repeatEnd = 1, combo = false, groupId = '0' } = {}) => [
    WebcastEvent.GIFT,
    {
      user: user(name),
      giftId: String(gift.id),
      repeatCount,
      repeatEnd,
      groupId,
      gift: { id: String(gift.id), name: gift.name, diamondCount: gift.diamonds, type: combo ? 1 : 2, combo },
      common: { msgId: msgId() },
    },
  ],
};

function send([event, data]) {
  try {
    simulateTikTokEvent(event, data, lastIo);
  } catch (err) {
    console.error('🧪 Simulador:', err?.message || err);
  }
}

// Un sticker para simular: primero uno que tenga sonido, si no, uno de la
// biblioteca; si no hay ninguno, uno inventado (sin sonido).
function pickSticker() {
  const withSound = Object.entries(getStickerSounds() || {})
    .filter(([, cfg]) => cfg && cfg.type === 'emote' && cfg.enabled !== false)
    .map(([key, cfg]) => ({ key, image: cfg.giftImage || null }));
  if (withSound.length) return withSound[seq % withSound.length];
  const lib = getStickerLibrary();
  if (lib.length) return { key: lib[0].key, image: lib[0].image };
  return { key: 'sticker-de-prueba', image: null };
}

function giftFrom(options = {}) {
  const id = options.giftId ?? options.id;
  if (id == null || id === '') return ROSE;
  return {
    id: Number.isFinite(Number(id)) ? Number(id) : String(id),
    name: String(options.giftName || options.name || 'Regalo'),
    diamonds: Math.max(0, Number(options.diamonds ?? options.diamondCount) || 0),
  };
}

// ---- Simulaciones que duran un rato ----

function status() {
  const list = [...runs];
  const main = list.find((r) => r.kind === 'full') || list[0] || null;
  return {
    running: list.length > 0,
    kind: main?.kind ?? null,
    done: main?.done ?? 0,
    total: main?.total ?? 0,
  };
}

function emitStatus() {
  lastIo?.emit('simulation', status());
}

function finished() {
  emitStatus();
  if (runs.size === 0) {
    const waiters = idleWaiters;
    idleWaiters = [];
    waiters.forEach((resolve) => resolve());
  }
}

// steps: [[milisegundos, () => evento]]
function startRun(kind, steps) {
  const run = { kind, timers: new Set(), total: steps.length, done: 0 };
  runs.add(run);
  for (const [at, fire] of steps) {
    const timer = setTimeout(() => {
      run.timers.delete(timer);
      if (!runs.has(run)) return;
      fire();
      run.done++;
      if (run.timers.size === 0) {
        runs.delete(run);
        finished();
      } else if (kind === 'full') {
        emitStatus();
      }
    }, at / speed);
    timer.unref?.();
    run.timers.add(timer);
  }
  emitStatus();
}

function comboSteps(name, gift, count, startAt = 0) {
  const groupId = String(9_000_000 + (++seq % 1_000_000));
  const n = Math.min(Math.max(2, Number(count) || 5), 99);
  const steps = [];
  for (let i = 1; i <= n; i++) {
    const last = i === n;
    steps.push([startAt + i * 400, () => send(build.gift(name, gift, { repeatCount: i, repeatEnd: last ? 1 : 0, combo: true, groupId }))]);
  }
  return steps;
}

function likeRainSteps(startAt = 0, events = 30, everyMs = 200) {
  const steps = [];
  for (let i = 0; i < events; i++) {
    const name = NAMES[i % NAMES.length];
    steps.push([startAt + i * everyMs, () => send(build.like(name, 5 + ((i * 7) % 21)))]);
  }
  return steps;
}

// Un LIVE corto (poco más de un minuto) con un poco de todo.
function fullSteps(options) {
  const big = options.giftId ? giftFrom(options) : GALAXY;
  const sticker = pickSticker();
  return [
    [0, () => send(build.member('ana'))],
    [2_000, () => send(build.chat('ana', '¡Hola! ¿Qué juegas hoy?'))],
    [5_000, () => send(build.like('beto', 15))],
    [6_000, () => send(build.like('carla', 30))],
    [8_000, () => send(build.follow('beto'))],
    [12_000, () => send(build.chat('beto', 'Este es un comentario de prueba para escuchar la voz.'))],
    [15_000, () => send(build.gift('carla', ROSE))],
    [20_000, () => send(build.sticker('dani', sticker))],
    ...likeRainSteps(25_000, 10, 500),
    [32_000, () => send(build.share('eva'))],
    ...comboSteps('fer', ROSE, 5, 36_000),
    [42_000, () => send(build.subscribe('gabi'))],
    [47_000, () => send(build.chat('gabi', '¡Ya me suscribí!'))],
    [52_000, () => send(build.gift('hugo', big))],
    [58_000, () => send(build.follow('ivan'))],
    [62_000, () => send(build.chat('ivan', '¡Gracias por el directo!'))],
  ];
}

// ---- Lo que usa el panel ----

const KINDS = {
  follow: () => {
    send(build.follow(pickName()));
    return 'Seguidor de prueba enviado.';
  },
  gift: (o) => {
    const gift = giftFrom(o);
    send(build.gift(pickName(), gift));
    return `Regalo de prueba enviado (${gift.name}).`;
  },
  combo: (o) => {
    const gift = giftFrom(o);
    const n = Math.min(Math.max(2, Number(o.count) || 5), 99);
    startRun('combo', comboSteps(pickName(), gift, n));
    return `Combo de prueba en marcha (${gift.name} x${n}).`;
  },
  subscribe: () => {
    send(build.subscribe(pickName()));
    return 'Suscripción de prueba enviada.';
  },
  sticker: () => {
    send(build.sticker(pickName(), pickSticker()));
    return 'Sticker de prueba enviado.';
  },
  likes: () => {
    startRun('likes', likeRainSteps());
    return 'Lluvia de likes de prueba en marcha (6 segundos).';
  },
  chat: (o) => {
    const text = String(o.comment || '').trim().slice(0, 200) || 'Hola, este es un comentario de prueba.';
    send(build.chat(pickName(), text));
    return 'Comentario de prueba enviado.';
  },
  share: () => {
    send(build.share(pickName()));
    return 'Compartido de prueba enviado.';
  },
  full: (o) => {
    for (const run of [...runs]) if (run.kind === 'full') stopRun(run);
    startRun('full', fullSteps(o));
    return 'Directo de prueba en marcha (1 minuto). Puedes detenerlo cuando quieras.';
  },
};

export const SIMULATION_KINDS = Object.keys(KINDS);

// kind: follow, gift, combo, subscribe, sticker, likes, chat, share, full.
export function simulate(kind, io, options = {}) {
  const run = KINDS[kind];
  if (!run) throw new Error(`Esto no se puede simular: «${String(kind ?? '')}».`);
  if (io) lastIo = io;
  const message = run(options || {});
  return { message, enVivo: isLiveInProgress() };
}

function stopRun(run) {
  for (const timer of run.timers) clearTimeout(timer);
  run.timers.clear();
  runs.delete(run);
}

export function stopSimulation() {
  const had = runs.size > 0;
  for (const run of [...runs]) stopRun(run);
  finished();
  return had;
}

export function getSimulationStatus() {
  return status();
}

// ---- Para pruebas ----

export function _setSpeedForTests(n) {
  speed = n > 0 ? n : 1;
}

export function _whenIdleForTests() {
  return new Promise((resolve) => {
    const done = () => setImmediate(resolve);
    if (runs.size === 0) done();
    else idleWaiters.push(done);
  });
}
