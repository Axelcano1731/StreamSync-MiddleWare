// controllers/tiktokController.js
import {
  createConnection,
  ControlEvent,
  WebcastEvent,
  refreshAvailableGifts,
  setConnection,
  disconnectConnection,
  getConnection,
  getGiftMap
} from "../services/tiktokService.js";
import { getConfig, updateConfig } from "../config/alertConfig.js";
import { processEvent } from "../services/eventEngine.js";
import { trackEvent } from "../services/statsTracker.js";
import { getStickerSoundForGift } from "../services/stickerSoundService.js";
import { seeSticker } from "../services/stickerLibrary.js";
import { beginLive, pauseLive, endLive } from "../services/liveSession.js";
import { isDuplicateMessage, isFirstFollow, isFirstSubscribe } from "../services/eventGuard.js";
import { recordRaw } from "../services/liveRecorder.js";
import {
  usuarioDe,
  personaDelMensaje,
  comentarioDe,
  likesDe,
  likesTotalesDe,
  espectadoresDe,
  primeraImagen,
  detalleDelRegalo,
  giftIdDe,
} from "../services/tiktokCampos.js";
import { EventEmitter } from "events";

// Profile picture cache — persists across events so chat can use pics from gift/follow/member
const profilePicCache = new Map();

// Dedupe CHAT.emotes ↔ evento EMOTE. TikTok normalmente manda los stickers
// embebidos en el CHAT (data.emotes), pero algunas versiones también disparan
// el evento EMOTE para el mismo sticker. Registramos cada emote ya emitido y
// dejamos que el CHAT sea la fuente principal; EMOTE solo actúa como respaldo
// cuando el CHAT no trajo el sticker.
const emoteDedupe = new Map(); // `${user}|${key}` -> timestamp
const EMOTE_DEDUPE_TTL = 4000;

function markEmoteEmitted(user, key) {
  const now = Date.now();
  emoteDedupe.set(`${user}|${key}`, now);
  if (emoteDedupe.size > 500) {
    for (const [k, ts] of emoteDedupe) {
      if (now - ts > EMOTE_DEDUPE_TTL) emoteDedupe.delete(k);
    }
  }
}

function wasEmoteRecentlyEmitted(user, key) {
  const ts = emoteDedupe.get(`${user}|${key}`);
  return ts != null && Date.now() - ts < EMOTE_DEDUPE_TTL;
}

function findAvatarUrl(user) {
  if (!user) return null;
  const directFields = [
    'profilePictureUrl', 'avatarMedium', 'avatarLarger', 'avatarThumb',
    'avatarUrl', 'avatar', 'profilePicture', 'cover'
  ];
  for (const f of directFields) {
    const val = user[f];
    if (typeof val === 'string' && val.startsWith('http')) return val;
    if (val && typeof val === 'object') {
      if (Array.isArray(val.urlList) && val.urlList[0]) return val.urlList[0];
      if (Array.isArray(val.url_list) && val.url_list[0]) return val.url_list[0];
      if (typeof val.url === 'string' && val.url.startsWith('http')) return val.url;
      if (Array.isArray(val) && typeof val[0] === 'string' && val[0].startsWith('http')) return val[0];
    }
  }
  // Scan ALL user properties for any avatar-like URL
  for (const [key, val] of Object.entries(user)) {
    if (key.toLowerCase().includes('avatar') || key.toLowerCase().includes('pic') || key.toLowerCase().includes('photo')) {
      if (typeof val === 'string' && val.startsWith('http')) return val;
      if (val && typeof val === 'object') {
        if (Array.isArray(val.urlList) && val.urlList[0]) return val.urlList[0];
        if (Array.isArray(val.url_list) && val.url_list[0]) return val.url_list[0];
        if (Array.isArray(val) && typeof val[0] === 'string') return val[0];
      }
    }
  }
  return null;
}

function cacheAndGetPic(user) {
  if (!user) return null;
  const userId = usuarioDe(user);
  const pic = findAvatarUrl(user);
  if (pic && userId) {
    profilePicCache.set(userId, pic);
    return pic;
  }
  // Return cached if we have one
  return userId ? (profilePicCache.get(userId) || null) : null;
}

// ====================== Conexión con TikTok ======================
//
// La conexión trabaja sola:
// - "Conectar sola" (encendido por defecto): al abrir la app se conecta con
//   el usuario guardado, sin tocar nada.
// - Si todavía no estás en vivo: "Esperando a que salgas en vivo" y revisa
//   cada 30 segundos.
// - Si la conexión se cae: reintenta con pausas cada vez más largas (hasta
//   60 segundos), sin límite, mientras el LIVE siga.
// - Cuando el LIVE termina: vuelve a esperar al siguiente.
// - Los errores se dicen en español: usuario no encontrado, sin internet,
//   TikTok no responde.

// liveMaxDelayMs: a mitad de un LIVE la pausa entre reintentos no pasa de
// 10 s (con 60 s, al volver internet tras un corte largo se perdía hasta casi
// un minuto de regalos esperando el siguiente intento).
const DEFAULT_TIMING = { waitMs: 30_000, baseDelayMs: 2_000, maxDelayMs: 60_000, liveMaxDelayMs: 10_000 };
let timing = { ...DEFAULT_TIMING };

// Solo para pruebas: pausas más cortas.
export function _setTimingForTests(overrides) {
  timing = { ...DEFAULT_TIMING, ...(overrides || {}) };
}

const CONNECTION_OPTIONS = {
  enableExtendedGiftInfo: true,
  processInitialData: true,
  fetchRoomInfoOnConnect: true,
};

const conn = {
  io: null,
  username: null,
  wanted: false, // la persona quiere estar conectada
  attempt: 0, // reintentos seguidos (para alargar la pausa)
  timer: null,
  lastStatus: { status: 'offline' },
  inLive: false, // TikTok confirmó que estás en vivo y el LIVE no ha terminado
};

// Conexiones que ya no valen (reemplazadas o cerradas a propósito): no deben
// emitir eventos ni programar reconexiones (eso causaba alertas DOBLES).
const retired = new WeakSet();

function normalizeUsername(value) {
  return String(value ?? '').trim().replace(/^@+/, '').trim();
}

function setStatus(status, extra = {}) {
  const previous = conn.lastStatus;
  const payload = { status, username: conn.username, ...extra };
  conn.lastStatus = payload;
  conn.io?.emit('status', payload);
  // Al registro solo los cambios (esperando una hora no llena el registro).
  if (previous?.status === status && previous?.message === extra.message) return;
  const detail = extra.message ? ` — ${extra.message}` : '';
  console.log(`📡 [TikTok] ${status}${conn.username ? ` @${conn.username}` : ''}${detail}`);
}

export function getConnectionStatus() {
  return conn.lastStatus;
}

// ¿Hay un LIVE en curso? La app de escritorio lo pregunta para no ofrecer
// reiniciar (actualización) en pleno directo. Cuenta también una caída a
// mitad del LIVE (reconectando o reintentando), no solo «conectada».
export function isLiveInProgress() {
  const { status } = conn.lastStatus;
  if (status === 'online' || status === 'reconnecting' || status === 'connecting') return true;
  // Reintentando tras una caída: solo si TikTok ya había dicho que estabas
  // en vivo (un usuario mal escrito antes de empezar no cuenta).
  return status === 'error' && conn.wanted && conn.inLive;
}

function clearTimer() {
  if (conn.timer) {
    clearTimeout(conn.timer);
    conn.timer = null;
  }
}

function later(fn, ms) {
  clearTimer();
  conn.timer = setTimeout(() => {
    conn.timer = null;
    fn();
  }, ms);
}

// 2 s, 4 s, 8 s, 16 s, 32 s, 60 s, 60 s... sin límite de intentos.
function nextDelay() {
  conn.attempt++;
  const max = conn.inLive ? Math.min(timing.maxDelayMs, timing.liveMaxDelayMs) : timing.maxDelayMs;
  return Math.min(timing.baseDelayMs * 2 ** (conn.attempt - 1), max);
}

function retireCurrent() {
  const current = getConnection();
  if (current) retired.add(current);
  disconnectConnection();
}

// Junta todos los mensajes de un error (la librería anida varios).
function errorText(err, depth = 0) {
  if (!err || depth > 4) return '';
  const parts = [err.code, err.name, err.constructor?.name, err.message];
  if (Array.isArray(err.errors)) parts.push(...err.errors.map((e) => errorText(e, depth + 1)));
  if (err.cause) parts.push(errorText(err.cause, depth + 1));
  return parts.filter(Boolean).join(' | ');
}

// Traduce un error de conexión a algo que se entienda.
export function classifyError(err, username = conn.username) {
  const text = errorText(err);
  if (/UserOfflineError|isn't online|is not online|offline/i.test(text)) {
    return { kind: 'offline', message: 'Esperando a que salgas en vivo' };
  }
  if (/19881007|user_not_found|user not found|user.?not.?exist/i.test(text)) {
    return { kind: 'notFound', message: `Usuario no encontrado: revisa que @${username} esté bien escrito.` };
  }
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ECONNABORTED|ERR_NETWORK|getaddrinfo|fetch failed|socket hang up|network/i.test(text)) {
    return { kind: 'network', message: 'Sin internet: revisa tu conexión. StreamSync vuelve a intentarlo sola.' };
  }
  return { kind: 'tiktok', message: 'TikTok no responde. StreamSync vuelve a intentarlo sola.' };
}

function waitForLive() {
  conn.attempt = 0;
  conn.inLive = false;
  setStatus('waiting', { message: 'Esperando a que salgas en vivo', nextCheckMs: timing.waitMs });
  later(attempt, timing.waitMs);
}

function handleFailure(err) {
  const { kind, message } = classifyError(err);
  if (kind === 'offline') return waitForLive();
  console.warn(`⚠️ [TikTok] ${errorText(err).slice(0, 300)}`);
  // Si el usuario no existe no tiene sentido insistir rápido: se revisa como
  // cuando se espera el LIVE, por si fue un error pasajero de TikTok.
  const delay = kind === 'notFound' ? timing.waitMs : nextDelay();
  setStatus('error', { message, reason: kind, nextRetryMs: delay });
  later(attempt, delay);
}

// Un intento: ¿está en vivo? -> conectar. Si no, esperar.
async function attempt() {
  if (!conn.wanted || !conn.username) return;
  clearTimer();
  retireCurrent();

  const connection = createConnection(conn.username, CONNECTION_OPTIONS);
  setConnection(connection, conn.username);
  const isStale = () => retired.has(connection) || getConnection() !== connection || !conn.wanted;

  let isLive;
  try {
    isLive = await connection.fetchIsLive();
  } catch (err) {
    if (!isStale()) handleFailure(err);
    return;
  }
  if (isStale()) return;
  if (!isLive) {
    retireCurrent();
    waitForLive();
    return;
  }

  conn.inLive = true;
  attachEventHandlers(connection, conn.io, isStale);
  setStatus('connecting', { message: 'Conectando con tu LIVE…' });
  try {
    await connection.connect();
  } catch (err) {
    if (!isStale()) handleFailure(err);
  }
}

// Conectar (botón del panel o "Conectar sola" al abrir la app).
export async function connectToTikTok(username, io) {
  const clean = normalizeUsername(username);
  if (!clean) return;
  console.log(`🆕 Solicitando conexión a @${clean}`);
  conn.io = io || conn.io;
  if (clean !== conn.username) conn.inLive = false;
  conn.username = clean;
  conn.wanted = true;
  conn.attempt = 0;
  rememberUsername(clean);
  await attempt();
}

// Al arrancar: si "Conectar sola" está encendido y hay usuario guardado.
// ====== SIMULADOR ======
// Una «conexión» de mentira con los mismos manejadores que la de TikTok, pero
// en modo prueba (ver attachEventHandlers). No toca la conexión real: se
// puede simular con el LIVE conectado o sin él.
let simConnection = null;
let simIo = null;

export function simulateTikTokEvent(event, data, io) {
  if (!simConnection || simIo !== io) {
    simConnection?.removeAllListeners();
    simConnection = new EventEmitter();
    simIo = io;
    attachEventHandlers(simConnection, io, () => false, { prueba: true });
  }
  simConnection.emit(event, data);
}

export function startAutoConnect(io) {
  conn.io = io;
  const settings = getConfig().tiktok || {};
  if (settings.autoConnect === false || !normalizeUsername(settings.username)) {
    setStatus('offline');
    return false;
  }
  connectToTikTok(settings.username, io);
  return true;
}

// Desconectar a propósito (botón del panel): deja de esperar y de reintentar.
export function disconnectFromTikTok() {
  conn.wanted = false;
  conn.inLive = false;
  conn.attempt = 0;
  clearTimer();
  retireCurrent();
  pauseLive(); // guarda el progreso; si vuelves al mismo LIVE, sigue
  setStatus('offline');
}

// Compatibilidad con código anterior.
export function cancelReconnect() {
  conn.wanted = false;
  conn.attempt = 0;
  clearTimer();
}

export function getTikTokSettings() {
  const settings = getConfig().tiktok || {};
  return {
    username: normalizeUsername(settings.username),
    autoConnect: settings.autoConnect !== false,
  };
}

// Guarda el usuario y/o "Conectar sola". Si no se puede guardar, lanza el
// error (el panel lo muestra en pantalla).
export function updateTikTokSettings(data = {}) {
  const next = {};
  if (data.username !== undefined) next.username = normalizeUsername(data.username);
  if (data.autoConnect !== undefined) next.autoConnect = data.autoConnect !== false;
  if (Object.keys(next).length) updateConfig('tiktok', next);
  return getTikTokSettings();
}

function rememberUsername(username) {
  try {
    if (getConfig().tiktok?.username !== username) updateConfig('tiktok', { username });
  } catch (err) {
    console.warn('No se pudo guardar el usuario de TikTok:', err.message);
  }
}

// ====================== Eventos del LIVE ======================

function attachEventHandlers(connection, io, isStale, { prueba = false } = {}) {
  // Eventos simulados (botones del Simulador): pasan por este mismo camino
  // que los de TikTok, para probar todo igual que en un LIVE, pero salen con
  // prueba: true y no cuentan en estadísticas, metas, registro del LIVE ni
  // biblioteca de stickers.
  const mark = (data) => (prueba ? { ...data, prueba: true } : data);
  const out = prueba ? { emit: (event, data) => io.emit(event, mark(data)) } : io;
  const track = prueba ? () => {} : trackEvent;
  const handle = prueba ? (type, data) => processEvent(type, mark(data)) : processEvent;
  const keepSticker = prueba ? () => {} : seeSticker;
  const record = prueba ? () => {} : recordRaw;
  const firstFollowOf = prueba ? () => true : isFirstFollow;
  const firstSubscribeOf = prueba ? () => true : isFirstSubscribe;
  const username = conn.username;

  // ====== ESTADO ======
  connection.on(ControlEvent.CONNECTED, async (state) => {
    if (isStale()) {
      console.warn(`♻️ Conexión duplicada a @${username} descartada (había otra activa)`);
      try { connection.disconnect(); } catch { /* noop */ }
      return;
    }
    console.log(`🔗 Conectado a @${username} | Room ID: ${state.roomId}`);
    conn.attempt = 0;
    await refreshAvailableGifts();
    if (isStale()) return; // mientras tanto se pidió otra conexión
    // Mismo LIVE (mismo roomId) -> se sigue sumando; otro LIVE -> de cero.
    const { resumed } = beginLive({ roomId: state.roomId, username });
    setStatus('online', { roomId: state.roomId, resumed });
  });

  connection.on(ControlEvent.DISCONNECTED, () => {
    // Si esta conexión ya fue reemplazada o cerrada a propósito, se ignora.
    if (isStale()) return;
    retired.add(connection);
    console.warn('🔌 Desconectado de TikTok Live');
    pauseLive(); // guarda y NO borra: si vuelve al mismo LIVE, sigue sumando
    const delay = nextDelay();
    setStatus('reconnecting', { attempt: conn.attempt, nextRetryMs: delay, message: 'Se cortó la conexión. Reconectando…' });
    // El siguiente intento revisa primero si el LIVE sigue: si terminó, espera.
    later(attempt, delay);
  });

  // Fin del LIVE. OJO: en tiktok-live-connector 2.x es WebcastEvent.STREAM_END
  // ("streamEnd"); ControlEvent.STREAM_END no existe y nunca se disparaba.
  connection.on(WebcastEvent.STREAM_END, ({ action } = {}) => {
    if (isStale()) return;
    retired.add(connection); // la librería se desconecta sola justo después
    console.log('📴 El LIVE terminó:', action);
    endLive();
    setStatus('ended', { action, message: 'El LIVE terminó.' });
    waitForLive();
  });

  // ====== CHAT ======
  // Los nombres de los datos cambian entre versiones de la librería (2.1 y
  // 2.6): se leen con services/tiktokCampos.js. Lo que sale hacia la página
  // de alertas y el panel conserva los nombres de siempre.
  connection.on(WebcastEvent.CHAT, (data) => {
    if (isStale() || isDuplicateMessage('chat', data)) return;
    const user = usuarioDe(data.user) ?? "Usuario desconocido";
    const comment = comentarioDe(data).replace(/\s+/g, " ").trim();
    const profilePic = cacheAndGetPic(data.user);

    const badges = data.user?.badges || data.user?.badgeList || data.badges || [];

    // Stickers de chat: TikTok los envía EMBEBIDOS dentro del mensaje de chat
    // (data.emotes[].emote), no en el evento EMOTE. Cada uno tiene emoteId + imageUrl.
    const stickers = Array.isArray(data.emotes)
      ? data.emotes
          .map((e) => ({
            emoteId: e?.emote?.emoteId ? String(e.emote.emoteId) : null,
            emoteImage: primeraImagen(e?.emote?.image),
          }))
          .filter((s) => s.emoteId || s.emoteImage)
      : [];

    // Identidad del usuario respecto al streamer. OJO: en tiktok-live-connector
    // v2 NO viene en data.user (isModerator/isSubscriber ya no existen ahí),
    // sino en data.userIdentity.*OfAnchor. Dejamos fallbacks por si cambia el
    // shape en el futuro.
    const identity = data.userIdentity || {};
    const fansClubLevel =
      Number(data.user?.fansClub?.data?.level) ||
      Number(data.user?.fansClubInfo?.fansLevel) ||
      0;
    const isMod = identity.isModeratorOfAnchor ?? data.user?.isModerator ?? false;
    const isSub =
      identity.isSubscriberOfAnchor ??
      data.user?.subscribeInfo?.isSubscribedToAnchor ??
      data.user?.isSubscribe ??
      false;
    const isFollowerOf = identity.isFollowerOfAnchor ?? data.user?.isFollower ?? false;

    const eventData = {
      uniqueId: user,
      comment,
      profilePic,
      stickers,
      isModerator: isMod,
      isSubscriber: isSub,
      badges,
      // topFanLevel = nivel del Club de Fans ("quiéreme"); 0 si no es miembro.
      topFanLevel: fansClubLevel,
      followRole: identity.isMutualFollowingWithAnchor ? 2 : isFollowerOf ? 1 : 0,
      teamMemberLevel: data.user?.teamMemberLevel ?? 0,
      isFollower: isFollowerOf,
      fansClub: data.user?.fansClub ?? null,
    };

    const idTag = `${isMod ? ' 🛡️MOD' : ''}${isSub ? ' ⭐SUB' : ''}${fansClubLevel ? ' 💖FAN' + fansClubLevel : ''}${isFollowerOf ? ' ➕FOLL' : ''}`;
    const stickerTag = stickers.length ? ` [+${stickers.length} sticker]` : '';
    console.log(`💬 [CHAT] ${user}:${idTag} ${comment}${stickerTag} | pic=${profilePic ? 'YES' : 'NULL(cache:' + profilePicCache.size + ')'}`);
    out.emit("chat", eventData);
    track('chat', eventData);
    handle('chat', eventData);

    // Anti-spam: un mensaje puede traer muchas copias del mismo sticker.
    // Disparamos el panel y el sonido SOLO una vez por sticker distinto por mensaje.
    const seenStickers = new Set();
    for (const st of stickers) {
      const key = st.emoteId || st.emoteImage;
      if (seenStickers.has(key)) continue;
      seenStickers.add(key);

      out.emit("emote", {
        uniqueId: user,
        emoteId: key,
        emoteImage: st.emoteImage,
        profilePic,
      });

      const stickerSound = getStickerSoundForGift(key);
      if (stickerSound && stickerSound.enabled !== false) {
        out.emit("stickerSound", {
          giftName: key,
          // Dirección del audio (/media/stickers/...), ya no el archivo completo.
          soundData: stickerSound.soundData,
          soundUrl: stickerSound.soundData,
          volume: stickerSound.volume,
          cooldownSec: stickerSound.cooldownSec ?? null,
          uniqueId: user,
          profilePic,
        });
      }

      // El CHAT es la fuente principal: marca el sticker para que el evento
      // EMOTE no lo vuelva a disparar si llega justo después.
      markEmoteEmitted(user, key);

      // Queda guardado en la biblioteca (para ponerle sonido sin estar en vivo).
      keepSticker({ key, image: st.emoteImage });
    }
  });

  // ====== LIKE ======
  connection.on(WebcastEvent.LIKE, (data) => {
    if (isStale() || isDuplicateMessage('like', data)) return;
    const user = usuarioDe(data.user) ?? "Usuario desconocido";
    const eventData = {
      uniqueId: user,
      likeCount: likesDe(data),
      totalLikeCount: likesTotalesDe(data),
    };

    console.log(`❤️ [LIKE] ${user} envió ${eventData.likeCount} likes`);
    out.emit("like", eventData);
    track('like', eventData);
    handle('like', eventData);
  });

  // ====== FOLLOW ======
  connection.on(WebcastEvent.FOLLOW, (data) => {
    if (isStale() || isDuplicateMessage('follow', data)) return;
    const user = usuarioDe(data.user) ?? "Usuario desconocido";
    const profilePic = cacheAndGetPic(data.user);
    // Cada persona cuenta una vez por LIVE (aunque deje de seguir y vuelva).
    // firstFollow es un campo nuevo para la página de alertas.
    const firstFollow = firstFollowOf(user);
    const eventData = { uniqueId: user, profilePic, firstFollow };

    out.emit("follow", eventData);
    if (!firstFollow) {
      console.log(`➕ [FOLLOW] ${user} volvió a seguir (ya contaba en este LIVE)`);
      return;
    }
    console.log(`➕ [FOLLOW] ${user} ahora sigue al streamer`);
    track('follow', eventData);
    handle('follow', eventData);
  });

  // ====== SHARE ======
  connection.on(WebcastEvent.SHARE, (data) => {
    if (isStale() || isDuplicateMessage('share', data)) return;
    const user = usuarioDe(data.user) ?? "Usuario desconocido";
    const eventData = { uniqueId: user };

    console.log(`↪️ [SHARE] ${user} compartió el directo`);
    out.emit("share", eventData);
    track('share', eventData);
    handle('share', eventData);
  });

  // ====== SUBSCRIBE (suscriptores) ======
  // tiktok-live-connector 2.6 no tiene WebcastEvent.SUBSCRIBE. Las suscripciones
  // llegan como SUB_NOTIFY ("subNotify") y, al unirse al equipo de Super Fans,
  // como SUPER_FAN_JOIN ("superFanJoin"). Las dos salen como "subscribe" (lo
  // que espera la página de alertas), una sola vez por persona en cada LIVE:
  // TikTok puede mandar las dos por la misma suscripción.
  const onSubscription = (tipo) => (data) => {
    if (isStale() || isDuplicateMessage(tipo, data)) return;
    // Tal cual llegó, en el registro del LIVE: para revisarlo después.
    record(tipo.toLowerCase(), data);
    // En superFanJoin el usuario puede no venir en data.user.
    const persona = personaDelMensaje(data, { excepto: username });
    const user = usuarioDe(persona);
    if (!user) {
      // Sin nombre no sale una alerta a nombre de nadie (ni una segunda
      // alerta si la misma suscripción llega también con el nombre).
      console.warn(`⭐ [SUBSCRIBE] llegó ${tipo} sin usuario: sin alerta (queda en el registro del LIVE)`);
      return;
    }
    if (!firstSubscribeOf(user)) {
      console.log(`⭐ [SUBSCRIBE] ${user} ya tuvo su alerta en este LIVE (${tipo})`);
      return;
    }
    const profilePic = cacheAndGetPic(persona);
    const eventData = { uniqueId: user, profilePic };

    console.log(`⭐ [SUBSCRIBE] ${user} se suscribió (${tipo})`);
    out.emit("subscribe", eventData);
    track('subscribe', eventData);
    handle('subscribe', eventData);
  };
  connection.on(WebcastEvent.SUB_NOTIFY, onSubscription('subNotify'));
  connection.on(WebcastEvent.SUPER_FAN_JOIN, onSubscription('superFanJoin'));

  // ====== GIFT ======
  connection.on(WebcastEvent.GIFT, async (data) => {
    try {
      // Mismo regalo que ya llegó (mismo msgId): no se cuenta dos veces.
      if (isStale() || isDuplicateMessage('gift', data)) return;
      // Combo de regalos "streakable": TikTok manda un evento por cada
      // repeticion mientras dura el combo. Ignoramos los frames intermedios y
      // procesamos solo el final (repeatEnd truthy), cuyo repeatCount ya trae el
      // TOTAL. Asi la alerta, el sonido, la voz, las stats y los comandos ocurren
      // UNA sola vez por combo.
      //
      // OJO (v2): el indicador FIABLE de combo es data.giftDetails.combo (bool),
      // NO data.giftType (no existe) ni data.giftDetails.giftType (esa es la
      // CATEGORIA del regalo: Rose=1, Heart Me=4...). Ademas todos los frames de
      // un combo comparten un groupId real (!= "0"); los regalos simples traen
      // groupId "0". Verificado en vivo con volcado de datos.
      const groupId = data.groupId != null ? String(data.groupId) : null;
      // Lo que el mensaje dice del regalo (giftDetails en 2.1, gift en 2.6).
      const detalle = detalleDelRegalo(data);
      const isStreak =
        detalle?.combo === true || (groupId != null && groupId !== '0');

      if (isStreak && data.repeatEnd != null && !data.repeatEnd) {
        return;
      }

      // Categoria del regalo (se conserva por compatibilidad aguas abajo).
      const giftType = detalle?.giftType ?? null;

      // Número, como siempre lo recibió la página de alertas (2.6 lo manda como texto).
      const giftId = giftIdDe(data);
      const repeatCount = data.repeatCount ?? 1;
      const userId = usuarioDe(data.user) ?? "Usuario desconocido";
      const profilePic = cacheAndGetPic(data.user);

      const giftMap = getGiftMap();
      // Preferimos el catálogo (fetchAvailableGifts) por diamantes fiables; si no,
      // usamos lo que trae el propio mensaje.
      let meta = (giftId != null ? giftMap.get(String(giftId)) : null) || detalle || data.extendedGiftInfo || null;

      if (!meta && giftId != null) {
        await refreshAvailableGifts();
        meta = giftMap.get(String(giftId));
      }

      const name = meta?.name ?? meta?.giftName ?? data.giftName ?? "Gift sin nombre";
      const cost = Number(meta?.diamond_count ?? meta?.diamondCount ?? 0) || 0;
      const giftImage = primeraImagen(meta?.image) ?? primeraImagen(meta?.giftImage);

      const eventData = {
        uniqueId: userId,
        giftName: name,
        repeatCount,
        diamondCount: cost,
        giftImage,
        profilePic,
        // Campos de streak + IDs únicos para deduplicar combos y entregas
        // repetidas aguas abajo (Avatar Battle, VS Battle).
        giftId: giftId ?? null,
        giftType,
        isStreak,
        repeatEnd: data.repeatEnd ?? null,
        groupId,
        msgId: data.common?.msgId ?? null,
      };

      console.log(`🎁 [GIFT] ${userId} → ${repeatCount}× ${name} • ${cost}💎 ${isStreak ? '[combo' : '[single'} grp=${groupId} msg=${String(eventData.msgId ?? '').slice(-6)}]`);
      out.emit("gift", eventData);
      track('gift', eventData);
      handle('gift', eventData);

      // Emit sticker sound if configured
      const stickerSound = getStickerSoundForGift(name);
      if (stickerSound && stickerSound.enabled !== false) {
        out.emit("stickerSound", {
          giftName: name,
          // Dirección del audio (/media/stickers/...), ya no el archivo completo.
          soundData: stickerSound.soundData,
          soundUrl: stickerSound.soundData,
          volume: stickerSound.volume,
          cooldownSec: stickerSound.cooldownSec ?? null,
          uniqueId: userId,
          profilePic,
        });
      }
    } catch (err) {
      console.error("Error procesando GIFT:", err);
    }
  });

  // ====== EMOTE (stickers de chat / suscripción) ======
  connection.on(WebcastEvent.EMOTE, (data) => {
    try {
      if (isStale() || isDuplicateMessage('emote', data)) return;
      const userId = usuarioDe(data.user) ?? "Usuario desconocido";
      const profilePic = cacheAndGetPic(data.user);

      // Algunas versiones entregan emoteList[], otras un único emote
      const emotes = data.emoteList ?? (data.emote ? [data.emote] : []);

      for (const emote of emotes) {
        const emoteId = emote?.emoteId ?? emote?.id ?? emote?.uuid ?? null;
        const emoteImage = primeraImagen(emote?.image ?? emote?.emoteImage);

        if (!emoteId && !emoteImage) continue;

        const key = emoteId ? String(emoteId) : emoteImage;

        // Respaldo: si el CHAT ya emitió este sticker hace un instante, no lo
        // dupliques (evita contar doble en la galería y sonar dos veces).
        if (wasEmoteRecentlyEmitted(userId, key)) continue;

        const eventData = {
          uniqueId: userId,
          emoteId: key,
          emoteImage,
          profilePic,
        };

        console.log(`🎟️ [EMOTE] ${userId} → sticker ${eventData.emoteId?.slice(0, 12)}…`);
        out.emit("emote", eventData);
        track('emote', eventData);
        handle('emote', eventData);

        // Reproducir sonido si este sticker tiene uno asignado (key = emoteId)
        const stickerSound = getStickerSoundForGift(eventData.emoteId);
        if (stickerSound && stickerSound.enabled !== false) {
          out.emit("stickerSound", {
            giftName: eventData.emoteId,
            // Dirección del audio (/media/stickers/...), ya no el archivo completo.
            soundData: stickerSound.soundData,
            soundUrl: stickerSound.soundData,
            volume: stickerSound.volume,
            cooldownSec: stickerSound.cooldownSec ?? null,
            uniqueId: userId,
            profilePic,
          });
        }

        markEmoteEmitted(userId, key);
        keepSticker({ key, image: emoteImage });
      }
    } catch (err) {
      console.error("Error procesando EMOTE:", err);
    }
  });

  // ====== MEMBER JOIN (new) ======
  connection.on(WebcastEvent.MEMBER, (data) => {
    if (isStale() || isDuplicateMessage('member', data)) return;
    const user = usuarioDe(data.user) ?? "Usuario desconocido";
    const profilePic = cacheAndGetPic(data.user);

    // Identidad respecto al streamer (para las Entradas de Superfans por defecto:
    // "*subscriber" / "*superfan"). Igual que en CHAT, en v2 viene en
    // data.userIdentity.*OfAnchor; dejamos fallbacks por si cambia el shape.
    const identity = data.userIdentity || {};
    const fansClubLevel =
      Number(data.user?.fansClub?.data?.level) ||
      Number(data.user?.fansClubInfo?.fansLevel) ||
      0;
    const isSub =
      identity.isSubscriberOfAnchor ??
      data.user?.subscribeInfo?.isSubscribedToAnchor ??
      data.user?.isSubscribe ??
      false;

    const eventData = {
      uniqueId: user,
      profilePic,
      actionId: data.actionId,
      isSubscriber: isSub,
      topFanLevel: fansClubLevel,
    };

    console.log(`👋 [JOIN] ${user} se unió al directo${isSub ? ' ⭐SUB' : ''}${fansClubLevel ? ' 💖FAN' + fansClubLevel : ''}`);
    out.emit("memberJoin", eventData);
    track('memberJoin', eventData);
    handle('memberJoin', eventData);
  });

  // ====== SUPER FAN ======
  // Otros avisos de Super Fans (no la unión al equipo, que va arriba como
  // suscripción). Solo se guardan en el registro del LIVE (sin alertas) para
  // revisarlos con un LIVE real.
  connection.on(WebcastEvent.SUPER_FAN, (data) => {
    if (isStale() || isDuplicateMessage('superFan', data)) return;
    console.log('⭐ [SUPERFAN] mensaje recibido (guardado en el registro del LIVE)');
    record('superfan', data);
  });

  // ====== ROOM USER (viewer count) ======
  connection.on(WebcastEvent.ROOM_USER, (data) => {
    if (isStale()) return;
    const viewerCount = espectadoresDe(data);
    console.log(`👁️ [VIEWERS] ${viewerCount} espectadores`);
    out.emit("roomUser", { viewerCount });
    track('roomUser', { viewerCount });
  });
}
