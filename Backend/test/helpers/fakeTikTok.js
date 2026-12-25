// test/helpers/fakeTikTok.js
//
// LIVE de TikTok simulado. Imita la conexión de tiktok-live-connector 2.x
// (mismos nombres de eventos y la misma forma de los datos) para probar
// StreamSync sin estar en vivo.
//
// Los datos de cada evento se arman con los mensajes de la propia librería:
// se codifican y se vuelven a leer, así llegan con la misma forma que en un
// LIVE (en 2.6: user.displayId, content, count, total como texto, gift...).
import { EventEmitter } from 'events';
import {
  ControlEvent,
  WebcastEvent,
  UserOfflineError,
  CommonMessageData,
  EmojiEmoteWithIndex,
  EmoteModel,
  Gift,
  ImageModel,
  MessageCommonText,
  Text,
  TextPiece,
  TextPieceUser,
  User,
  UserIdentity,
  WebcastBarrageMessage,
  WebcastChatMessage,
  WebcastGiftMessage,
  WebcastLikeMessage,
  WebcastMemberMessage,
  WebcastRoomUserSeqMessage,
  WebcastSocialMessage,
  WebcastSubNotifyMessage,
} from 'tiktok-live-connector';

// Un mensaje con todos sus campos en blanco y encima los datos dados (la
// librería no rellena los que faltan al codificar).
const base = (Tipo, datos = {}) => ({ ...Tipo.decode(new Uint8Array()), ...datos });
const imagen = (url) => base(ImageModel, { urlList: [url] });
const comun = ({ displayText, ...c } = {}) =>
  base(CommonMessageData, { ...c, ...(displayText ? { displayText: base(MessageCommonText, displayText) } : {}) });

// Como llega de TikTok: el mensaje se codifica y se lee con la librería.
function comoTikTok(Tipo, { common, ...datos }) {
  const mensaje = base(Tipo, { ...datos, ...(common ? { common: comun(common) } : {}) });
  return Tipo.decode(Tipo.encode(mensaje).finish());
}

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

  // En 2.6 el usuario (@) viene en displayId y la foto en avatarThumb.
  const user = (uniqueId) =>
    base(User, {
      id: String(7_100_000_000_000_000_000n + BigInt(uniqueId.length)),
      displayId: uniqueId,
      nickname: uniqueId,
      avatarThumb: imagen(`https://example.invalid/${uniqueId}.jpg`),
    });
  const sinIdentidad = () => base(UserIdentity);

  const send = (event, data) => {
    const conn = live.current();
    if (!conn || !conn.connected) throw new Error('No hay conexión simulada activa');
    conn.emit(event, data);
    return data;
  };

  // ---- Eventos del LIVE ----
  // Likes: count = los de este mensaje; total = todos los del LIVE (texto).
  live.like = (uniqueId, likeCount = 15, extra = {}) =>
    send(WebcastEvent.LIKE, comoTikTok(WebcastLikeMessage, { user: user(uniqueId), count: likeCount, total: String(likeCount), common: { msgId: nextMsgId() }, ...extra }));

  live.chat = (uniqueId, comment, extra = {}) =>
    send(WebcastEvent.CHAT, comoTikTok(WebcastChatMessage, { user: user(uniqueId), content: comment, emotes: [], userIdentity: sinIdentidad(), common: { msgId: nextMsgId() }, ...extra }));

  live.sticker = (uniqueId, emoteId, extra = {}) =>
    send(WebcastEvent.CHAT, comoTikTok(WebcastChatMessage, {
      user: user(uniqueId),
      content: '',
      emotes: [base(EmojiEmoteWithIndex, { emote: base(EmoteModel, { emoteId: String(emoteId), image: imagen(`https://example.invalid/${emoteId}.png`) }) })],
      userIdentity: sinIdentidad(),
      common: { msgId: nextMsgId() },
      ...extra,
    }));

  // Regalo. Un regalo simple llega en un solo mensaje (groupId "0"); un combo
  // llega con varios mensajes del mismo groupId y el último trae repeatEnd.
  live.gift = (uniqueId, gift = ROSE, { repeatCount = 1, msgId = nextMsgId(), combo = false, groupId, repeatEnd = 1 } = {}) =>
    send(WebcastEvent.GIFT, comoTikTok(WebcastGiftMessage, {
      user: user(uniqueId),
      giftId: String(gift.id),
      repeatCount,
      repeatEnd,
      groupId: groupId ?? (combo ? '9001' : '0'),
      gift: base(Gift, { id: String(gift.id), name: gift.name, diamondCount: gift.diamonds, type: 1, combo, image: imagen(`https://example.invalid/${gift.id}.png`) }),
      common: { msgId },
    }));

  // Seguir y compartir llegan en el mismo tipo de mensaje; la librería los
  // separa por la clave del texto (displayText.key).
  live.follow = (uniqueId, extra = {}) =>
    send(WebcastEvent.FOLLOW, comoTikTok(WebcastSocialMessage, { user: user(uniqueId), common: { msgId: nextMsgId(), displayText: { key: 'pm_mt_msg_viewer_follow' } }, ...extra }));

  live.share = (uniqueId, extra = {}) =>
    send(WebcastEvent.SHARE, comoTikTok(WebcastSocialMessage, { user: user(uniqueId), common: { msgId: nextMsgId(), displayText: { key: 'pm_mt_msg_viewer_share' } }, ...extra }));

  // Suscripciones. tiktok-live-connector 2.6 NO tiene WebcastEvent.SUBSCRIBE:
  // llegan como SUB_NOTIFY ("subNotify"), con el usuario en data.user...
  live.subNotify = (uniqueId, extra = {}) =>
    send(WebcastEvent.SUB_NOTIFY, comoTikTok(WebcastSubNotifyMessage, { user: user(uniqueId), subMonth: '1', common: { msgId: nextMsgId() }, ...extra }));
  live.subscribe = live.subNotify;
  // ...y al unirse al equipo de Super Fans, como SUPER_FAN_JOIN ("superFanJoin").
  // La librería lo saca de un WebcastBarrageMessage cuyo texto es
  // "ttlive_superfan_commentnotif_superfanjoined", y ahí el usuario puede NO
  // venir en data.user sino dentro del texto (una pieza de tipo usuario).
  // conStreamer: el texto nombra también al streamer, antes que al fan.
  // enDataUser: además viene en data.user. uniqueId null: no viene en ningún lado.
  live.superFanJoin = (uniqueId, { enDataUser = false, conStreamer = null, ...extra } = {}) => {
    const pieza = (u) => base(TextPiece, { type: 11, userValue: base(TextPieceUser, { user: user(u) }) });
    const piezas = [conStreamer, uniqueId].filter(Boolean).map(pieza);
    return send(WebcastEvent.SUPER_FAN_JOIN, comoTikTok(WebcastBarrageMessage, {
      ...(enDataUser ? { user: user(uniqueId) } : {}),
      content: base(Text, { key: 'ttlive_superfan_commentnotif_superfanjoined', defaultPattern: '{0:user} se unió al equipo de Super Fans', pieces: piezas }),
      common: { msgId: nextMsgId() },
      ...extra,
    }));
  };

  live.member = (uniqueId, extra = {}) =>
    send(WebcastEvent.MEMBER, comoTikTok(WebcastMemberMessage, { user: user(uniqueId), action: 1, common: { msgId: nextMsgId() }, ...extra }));

  // Espectadores: en 2.6 llegan en total, como texto.
  live.viewers = (viewerCount) => send(WebcastEvent.ROOM_USER, comoTikTok(WebcastRoomUserSeqMessage, { total: String(viewerCount) }));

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
