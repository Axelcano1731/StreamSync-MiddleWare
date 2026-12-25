// controllers/kickController.js
//
// Traduce los eventos de Kick a los MISMOS tipos que ya procesa el motor
// (`chat`, `subscribe`...), así todo lo que hay montado encima —alertas, TTS,
// overlays, Minecraft, juegos— funciona igual venga de TikTok o de Kick.
//
// Cada evento lleva `platform: 'kick'` para poder distinguirlo en el frontend
// sin romper nada de lo que ya consume estos eventos.
import {
  KickConnection,
  getKickConnection,
  setKickConnection,
  disconnectKick,
} from '../services/kickService.js';
import { processEvent } from '../services/eventEngine.js';
import { trackEvent } from '../services/statsTracker.js';

// Kick no manda la foto de perfil en cada mensaje, solo al principio de la
// sesión de chat de cada usuario; se cachea igual que en TikTok.
const picCache = new Map();

function cachePic(user) {
  const id = user?.id ?? user?.username;
  const pic = user?.profile_pic || null;
  if (!id) return pic;
  if (pic) picCache.set(String(id), pic);
  return pic || picCache.get(String(id)) || null;
}

// Kick marca mod/sub/OG/founder como "badges" dentro de identity.
function readBadges(sender) {
  const badges = sender?.identity?.badges || [];
  const tipos = new Set(badges.map((b) => String(b?.type || '').toLowerCase()));
  return {
    badges,
    isModerator: tipos.has('moderator'),
    isSubscriber: tipos.has('subscriber') || tipos.has('founder'),
    isOG: tipos.has('og'),
    isVIP: tipos.has('vip'),
    // Kick no tiene "Club de Fans" como TikTok: el equivalente más cercano en
    // antigüedad es el badge de suscriptor con meses.
    subMonths: Number(badges.find((b) => b?.type === 'subscriber')?.count) || 0,
  };
}

export async function connectToKick(channel, io) {
  const slug = String(channel || '').trim().replace(/^@/, '').toLowerCase();
  if (!slug) {
    io.emit('kickStatus', { status: 'error', message: 'Falta el nombre del canal de Kick' });
    return;
  }

  // Una sola conexión a la vez, igual que TikTok.
  disconnectKick();

  const connection = new KickConnection(slug);
  setKickConnection(connection, slug);

  // Si mientras conectaba se pidió otra conexión, ésta queda obsoleta y no debe
  // emitir nada (mismo problema que causaba alertas dobles en TikTok).
  const isStale = () => getKickConnection() !== connection;

  connection.on('error', (err) => {
    if (isStale()) return;
    console.warn('⚠️ [KICK] error:', err.message);
    io.emit('kickStatus', { status: 'error', message: err.message });
  });

  connection.on('disconnected', () => {
    if (isStale()) return;
    console.warn('🔌 [KICK] desconectado');
    io.emit('kickStatus', { status: 'offline', channel: slug });
  });

  // ====== CHAT ======
  connection.on('chat', (d) => {
    if (isStale()) return;
    const sender = d?.sender || {};
    const user = sender.username || 'Usuario desconocido';
    const comment = String(d?.content ?? '').replace(/\s+/g, ' ').trim();
    const pic = cachePic(sender);
    const ident = readBadges(sender);

    // Kick incrusta emotes en el texto como [emote:ID:nombre].
    const stickers = [...comment.matchAll(/\[emote:(\d+):([^\]]*)\]/g)].map((m) => ({
      emoteId: m[1],
      emoteImage: `https://files.kick.com/emotes/${m[1]}/fullsize`,
    }));
    const limpio = comment.replace(/\[emote:\d+:[^\]]*\]/g, '').replace(/\s+/g, ' ').trim();

    const eventData = {
      platform: 'kick',
      uniqueId: user,
      comment: limpio,
      profilePic: pic,
      stickers,
      isModerator: ident.isModerator,
      isSubscriber: ident.isSubscriber,
      badges: ident.badges,
      topFanLevel: 0,
      followRole: 0,
      teamMemberLevel: 0,
      isFollower: false,
      fansClub: null,
    };

    const tag = `${ident.isModerator ? ' 🛡️MOD' : ''}${ident.isSubscriber ? ' ⭐SUB' : ''}${ident.isOG ? ' 🏅OG' : ''}`;
    console.log(`🟢 [KICK CHAT] ${user}:${tag} ${limpio}`);
    io.emit('chat', eventData);
    trackEvent('chat', eventData);
    processEvent('chat', eventData);
  });

  // ====== SUSCRIPCIÓN ======
  connection.on('subscription', (d) => {
    if (isStale()) return;
    const eventData = {
      platform: 'kick',
      uniqueId: d?.username || 'alguien',
      profilePic: null,
      subMonths: Number(d?.months) || 1,
    };
    console.log(`🟢 [KICK SUB] ${eventData.uniqueId} (${eventData.subMonths} meses)`);
    io.emit('subscribe', eventData);
    trackEvent('subscribe', eventData);
    processEvent('subscribe', eventData);
  });

  // ====== SUSCRIPCIONES REGALADAS ======
  // Kick manda un solo evento con la lista de agraciados. Se emite una alerta
  // por cada uno para que suene igual que una sub normal.
  connection.on('giftedSubscriptions', (d) => {
    if (isStale()) return;
    const gifter = d?.gifter_username || 'alguien';
    const receptores = Array.isArray(d?.gifted_usernames) ? d.gifted_usernames : [];
    console.log(`🟢 [KICK GIFTSUB] ${gifter} regaló ${receptores.length} subs`);
    for (const receptor of receptores) {
      const eventData = {
        platform: 'kick',
        uniqueId: receptor,
        gifterUniqueId: gifter,
        profilePic: null,
        subMonths: 1,
        isGifted: true,
      };
      io.emit('subscribe', eventData);
      trackEvent('subscribe', eventData);
      processEvent('subscribe', eventData);
    }
  });

  // ====== ESTADO DEL DIRECTO ======
  connection.on('live', () => {
    if (isStale()) return;
    console.log(`🟢 [KICK] ${slug} está en vivo`);
    io.emit('kickStatus', { status: 'live', channel: slug });
  });

  connection.on('offline', () => {
    if (isStale()) return;
    console.log(`🟢 [KICK] ${slug} terminó el directo`);
    io.emit('kickStatus', { status: 'ended', channel: slug });
  });

  connection.on('followersUpdated', (d) => {
    if (isStale()) return;
    // Kick manda el total, no quién siguió: sirve para un contador, no para
    // disparar la alerta de seguidor (que necesita el nombre).
    io.emit('kickFollowers', { channel: slug, count: d?.followersCount ?? null });
  });

  try {
    const info = await connection.connect();
    if (isStale()) {
      connection.disconnect();
      return;
    }
    console.log(
      `🟢 Conectado a Kick: ${info.username} | chatroom ${info.chatroomId} | ` +
        `${info.isLive ? `EN VIVO (${info.viewers} espectadores)` : 'offline'}`
    );
    // OJO: aquí NO se llama a startAlertSession. Esa lista ("una alerta de
    // seguidor por persona y directo") es compartida, y reiniciarla al conectar
    // Kick le borraría el antispam a un directo de TikTok en curso. Además Kick
    // no da el nombre en los follows, así que no tiene nada que deduplicar.
    io.emit('kickStatus', { status: 'online', channel: slug, ...info });
  } catch (err) {
    if (isStale()) return;
    console.error('❌ [KICK] no se pudo conectar:', err.message);
    io.emit('kickStatus', { status: 'error', message: err.message });
    disconnectKick();
  }
}

export function disconnectFromKick(io) {
  disconnectKick();
  if (io) io.emit('kickStatus', { status: 'offline' });
}
