// test/helpers/fakeTikTok.js
//
// LIVE de TikTok simulado. Imita la conexión de tiktok-live-connector 2.x
// (mismos nombres de eventos y la misma forma de los datos) para probar
// StreamSync sin estar en vivo.
import { EventEmitter } from 'events';
import { ControlEvent, WebcastEvent, UserOfflineError } from 'tiktok-live-connector';

let msgSeq = 1;
const nextMsgId = () => String(7_400_000_000_000_000_000n + BigInt(msgSeq++));

export const GALAXY = { id: 11046, name: 'Galaxy', diamonds: 1000 };
export const ROSE = { id: 5655, name: 'Rose', diamonds: 1 };

export function createFakeLive({ roomId = '7450000000000000001', isLive = true } = {}) {
  const live = {
    roomId,
    isLive,
    connections: [],
    connectError: null, // si tiene valor, connect() falla con este error
    fetchError: null, // si tiene valor, fetchIsLive() falla con este error
    fetchIsLiveCalls: 0,
    gifts: [
      { id: ROSE.id, name: ROSE.name, diamond_count: ROSE.diamonds, image: { url_list: ['https://example.invalid/rose.png'] } },
      { id: GALAXY.id, name: GALAXY.name, diamond_count: GALAXY.diamonds, image: { url_list: ['https://example.invalid/galaxy.png'] } },
    ],
  };

  class FakeConnection extends EventEmitter {
    constructor(uniqueId, options) {
      super();
      this.uniqueId = uniqueId;
      this.options = options;
      this.connected = false;
      live.connections.push(this);
    }

    get isConnected() {
      return this.connected;
    }

    get roomId() {
      return live.roomId;
    }

    async fetchIsLive() {
      live.fetchIsLiveCalls++;
      if (live.fetchError) throw live.fetchError;
      return live.isLive;
    }

    async fetchAvailableGifts() {
      return live.gifts;
    }

    async connect() {
      if (live.connectError) throw live.connectError;
      if (!live.isLive) throw new UserOfflineError("The requested user isn't online :(");
      this.connected = true;
      const state = { isConnected: true, roomId: live.roomId };
      this.emit(ControlEvent.CONNECTED, state);
      return state;
    }

    async disconnect() {
      if (!this.connected) return;
      this.connected = false;
      this.emit(ControlEvent.DISCONNECTED, { code: 1000, reason: 'cerrada' });
    }
  }

  live.factory = (uniqueId, options) => new FakeConnection(uniqueId, options);
  live.current = () => live.connections[live.connections.length - 1] || null;

  const user = (uniqueId) => ({
    uniqueId,
    nickname: uniqueId,
    profilePicture: { url: [`https://example.invalid/${uniqueId}.jpg`] },
  });

  const send = (event, data) => {
    const conn = live.current();
    if (!conn || !conn.connected) throw new Error('No hay conexión simulada activa');
    conn.emit(event, data);
    return data;
  };

  // ---- Eventos del LIVE ----
  live.like = (uniqueId, likeCount = 15, extra = {}) =>
    send(WebcastEvent.LIKE, { user: user(uniqueId), likeCount, totalLikeCount: likeCount, common: { msgId: nextMsgId() }, ...extra });

  live.chat = (uniqueId, comment, extra = {}) =>
    send(WebcastEvent.CHAT, { user: user(uniqueId), comment, emotes: [], userIdentity: {}, common: { msgId: nextMsgId() }, ...extra });

  live.sticker = (uniqueId, emoteId, extra = {}) =>
    send(WebcastEvent.CHAT, {
      user: user(uniqueId),
      comment: '',
      emotes: [{ emote: { emoteId: String(emoteId), image: { imageUrl: `https://example.invalid/${emoteId}.png` } } }],
      userIdentity: {},
      common: { msgId: nextMsgId() },
      ...extra,
    });

  // Regalo. Un regalo simple llega en un solo mensaje (groupId "0"); un combo
  // llega con varios mensajes del mismo groupId y el último trae repeatEnd.
  live.gift = (uniqueId, gift = ROSE, { repeatCount = 1, msgId = nextMsgId(), combo = false, groupId, repeatEnd = 1 } = {}) =>
    send(WebcastEvent.GIFT, {
      user: user(uniqueId),
      giftId: gift.id,
      repeatCount,
      repeatEnd,
      groupId: groupId ?? (combo ? '9001' : '0'),
      giftDetails: { giftName: gift.name, diamondCount: gift.diamonds, giftType: 1, combo },
      common: { msgId },
    });

  live.follow = (uniqueId, extra = {}) =>
    send(WebcastEvent.FOLLOW, { user: user(uniqueId), common: { msgId: nextMsgId() }, ...extra });

  live.share = (uniqueId, extra = {}) =>
    send(WebcastEvent.SHARE, { user: user(uniqueId), common: { msgId: nextMsgId() }, ...extra });

  // OJO: tiktok-live-connector 2.1.0 NO tiene WebcastEvent.SUBSCRIBE, así que
  // hoy StreamSync nunca recibe este evento de TikTok. Se deja para cuando la
  // librería lo tenga (o para Kick, que sí manda suscripciones).
  live.subscribe = (uniqueId, extra = {}) =>
    send(WebcastEvent.SUBSCRIBE ?? 'subscribe', { user: user(uniqueId), common: { msgId: nextMsgId() }, ...extra });

  live.member = (uniqueId, extra = {}) =>
    send(WebcastEvent.MEMBER, { user: user(uniqueId), actionId: 1, userIdentity: {}, common: { msgId: nextMsgId() }, ...extra });

  live.viewers = (viewerCount) => send(WebcastEvent.ROOM_USER, { viewerCount });

  // ---- Fallos ----
  // Se cae la conexión (como si se cortara internet un momento).
  live.drop = () => {
    const conn = live.current();
    if (!conn || !conn.connected) return;
    conn.connected = false;
    conn.emit(ControlEvent.DISCONNECTED, { code: 1006, reason: 'caída simulada' });
  };

  // Termina el LIVE. Igual que la librería real: primero "streamEnd"
  // (WebcastEvent.STREAM_END; ControlEvent.STREAM_END no existe) y después
  // se desconecta sola.
  live.end = () => {
    live.isLive = false;
    const conn = live.current();
    if (!conn || !conn.connected) return;
    conn.emit(WebcastEvent.STREAM_END, { action: 3 });
    conn.connected = false;
    conn.emit(ControlEvent.DISCONNECTED, { code: 1000, reason: 'LIVE terminado' });
  };

  return live;
}

export { nextMsgId };
