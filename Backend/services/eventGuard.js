// services/eventGuard.js
//
// Que nada cuente doble:
// - Mensajes repetidos: TikTok a veces manda el mismo mensaje dos veces (y al
//   reconectar vuelve a mandar los últimos). Cada mensaje trae un número único
//   (msgId); si ya lo vimos, se descarta.
// - Seguidores: cada persona cuenta una vez por LIVE, aunque deje de seguir y
//   vuelva a seguir.
// - Suscripciones: una alerta por persona en cada LIVE (TikTok puede avisar
//   dos veces: subNotify y superFanJoin).
// Las listas se guardan con el progreso del LIVE (liveSession), así que
// también sirven después de cerrar y abrir la app.
import { registerSessionPart } from './liveSession.js';

const MAX_MESSAGES = 5000; // en memoria (los últimos minutos de un LIVE movido)
const SAVED_MESSAGES = 2000; // en disco: lo que TikTok puede volver a mandar

const seenMessages = new Set(); // en orden de llegada
const followers = new Set();
const subscribers = new Set();

// Clave de un mensaje. En los regalos se incluye el paso del combo: si TikTok
// repitiera el msgId en cada paso, el paso final (el que cuenta) no se pierde.
function messageKey(type, data) {
  const msgId = data?.common?.msgId ?? data?.msgId;
  if (msgId == null || msgId === '' || msgId === '0') return null;
  if (type === 'gift') return `gift:${msgId}:${data.repeatCount ?? ''}:${data.repeatEnd ?? ''}`;
  return `${type}:${msgId}`;
}

// true si este mensaje ya llegó antes (y hay que descartarlo).
export function isDuplicateMessage(type, data) {
  const key = messageKey(type, data);
  if (!key) return false;
  if (seenMessages.has(key)) return true;
  seenMessages.add(key);
  if (seenMessages.size > MAX_MESSAGES) {
    // El más viejo primero (un Set recuerda el orden).
    seenMessages.delete(seenMessages.values().next().value);
  }
  return false;
}

// true la primera vez que esta persona sigue en este LIVE.
export function isFirstFollow(uniqueId) {
  if (!uniqueId) return true;
  if (followers.has(uniqueId)) return false;
  followers.add(uniqueId);
  return true;
}

// true la primera vez que esta persona se suscribe en este LIVE.
export function isFirstSubscribe(uniqueId) {
  if (!uniqueId) return true;
  if (subscribers.has(uniqueId)) return false;
  subscribers.add(uniqueId);
  return true;
}

registerSessionPart('eventGuard', {
  export() {
    return {
      messages: Array.from(seenMessages).slice(-SAVED_MESSAGES),
      followers: Array.from(followers),
      subscribers: Array.from(subscribers),
    };
  },
  import(data) {
    seenMessages.clear();
    followers.clear();
    subscribers.clear();
    for (const key of Array.isArray(data?.messages) ? data.messages : []) seenMessages.add(key);
    for (const user of Array.isArray(data?.followers) ? data.followers : []) followers.add(user);
    // Guardados antes de que existiera esta lista: no traen subscribers.
    for (const user of Array.isArray(data?.subscribers) ? data.subscribers : []) subscribers.add(user);
  },
  reset() {
    // Otro LIVE: otra lista de seguidores y de suscritos. Los mensajes vistos
    // se conservan (son únicos de todos modos).
    followers.clear();
    subscribers.clear();
  },
});
