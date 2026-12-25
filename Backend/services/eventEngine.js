import { getConfig } from '../config/alertConfig.js';
import { searchAndPlay, searchAndQueue, skipTrack, getCurrentTrack, getSpotifyStatus } from './spotifyService.js';
import { dispatchWebhooks } from './webhookService.js';
import { handleMinecraftActions } from './minecraftActionsService.js';
import { handleEvent as handleAvatarBattle } from './avatarBattleService.js';
import { handleAlertEvent } from './alertMediaService.js';
import { handleEntranceEvent } from './entranceService.js';
import { handleGameActions } from './gameActionsService.js';
import { isBlocked, hasSpanishBlocked, cleanForSpeech, cutToLength } from './ttsText.js';

/**
 * Event Engine — Processes stream events through configurable rules
 * Trigger -> Condition -> Action pipeline
 * Includes chat command processing, alert rendering, TTS and webhooks.
 */

// Últimas alertas que salieron (solo para consultarlas). Antes se guardaban
// TODAS y nunca se borraban: en un LIVE largo la memoria subía sin parar.
let eventQueue = [];
const MAX_RECENT_ALERTS = 100;
let ioRef = null;

const spamTracker = new Map();
const SPAM_WINDOW = 5000;
const SPAM_THRESHOLD = 10;

const commandCooldown = new Map();
const COMMAND_COOLDOWN = 3000;
const songRequestCooldown = new Map(); // usuario -> timestamp de su última petición

const PREVIEW_EVENT_DATA = {
  gift: {
    uniqueId: 'streamsync_preview',
    giftName: 'Galaxy',
    repeatCount: 1,
    diamondCount: 1000,
  },
  follow: {
    uniqueId: 'nuevo_seguidor',
  },
  share: {
    uniqueId: 'community_boost',
  },
  chat: {
    uniqueId: 'viewer_activo',
    comment: 'Este es un mensaje de prueba para tu overlay.',
  },
  like: {
    uniqueId: 'like_machine',
    likeCount: 25,
    totalLikeCount: 250,
  },
  memberJoin: {
    uniqueId: 'nuevo_viewer',
  },
};

export function initEngine(io) {
  ioRef = io;
}

function emitGoalProgress(goals) {
  if (!ioRef) {
    return;
  }

  ioRef.emit('goalProgress', goals);
  ioRef.of('/overlay').emit('goalProgress', goals);
}

function syncGoalProgress(eventType, data) {
  const config = getConfig();
  const goals = config.goals || {};
  let changed = false;

  switch (eventType) {
    case 'like':
      if (goals.likes?.enabled) {
        goals.likes.current += data.likeCount || 1;
        changed = true;
      }
      break;
    case 'follow':
      if (goals.followers?.enabled) {
        goals.followers.current += 1;
        changed = true;
      }
      break;
    case 'gift':
      if (goals.gifts?.enabled) {
        goals.gifts.current += data.repeatCount || 1;
        changed = true;
      }
      if (goals.diamonds?.enabled) {
        const diamonds = typeof data.diamondCount === 'number' ? data.diamondCount : 0;
        goals.diamonds.current += diamonds * (data.repeatCount || 1);
        changed = true;
      }
      break;
    default:
      break;
  }

  if (changed) {
    emitGoalProgress(goals);
  }
}

function containsBlockedWords(text, blockedWords = []) {
  if (!text || blockedWords.length === 0) return false;
  const lower = text.toLowerCase();
  return blockedWords.some((word) => lower.includes(word.toLowerCase()));
}

function isSpamming(userId) {
  const now = Date.now();
  const tracker = spamTracker.get(userId);

  if (!tracker || now - tracker.lastTime > SPAM_WINDOW) {
    spamTracker.set(userId, { count: 1, lastTime: now });
    return false;
  }

  tracker.count += 1;
  tracker.lastTime = now;
  return tracker.count > SPAM_THRESHOLD;
}

function isOnCooldown(userId) {
  const last = commandCooldown.get(userId);
  if (!last || Date.now() - last > COMMAND_COOLDOWN) {
    commandCooldown.set(userId, Date.now());
    return false;
  }
  return true;
}

function getDefaultAlertTitle(eventType) {
  switch (eventType) {
    case 'gift':
      return 'Nuevo regalo';
    case 'follow':
      return 'Nuevo seguidor';
    case 'share':
      return 'Directo compartido';
    case 'chat':
      return 'Nuevo comentario';
    case 'like':
      return 'Likes en vivo';
    case 'memberJoin':
      return 'Nuevo viewer';
    default:
      return 'Nueva alerta';
  }
}

function getDefaultAlertMessage(eventType, data) {
  switch (eventType) {
    case 'gift':
      return `${data.uniqueId} envio ${data.repeatCount || 1}x ${data.giftName || 'Regalo'}`;
    case 'follow':
      return `${data.uniqueId} empezo a seguirte`;
    case 'share':
      return `${data.uniqueId} compartio tu live`;
    case 'chat':
      return `${data.uniqueId}: ${data.comment || ''}`;
    case 'like':
      return `${data.uniqueId} envio ${data.likeCount || 1} likes`;
    case 'memberJoin':
      return `${data.uniqueId} se unio al directo`;
    default:
      return '';
  }
}

function buildTemplateContext(eventType, data) {
  return {
    eventType,
    user: data.uniqueId || data.user?.uniqueId || 'unknown',
    comment: data.comment || '',
    likeCount: data.likeCount || 0,
    totalLikeCount: data.totalLikeCount || 0,
    repeatCount: data.repeatCount || 1,
    giftName: data.giftName || 'Regalo',
    diamondCount: data.diamondCount || 0,
    viewerCount: data.viewerCount || 0,
  };
}

function applyTemplate(template, context, fallback) {
  const base = template || fallback || '';
  return base.replace(/\{(\w+)\}/g, (_, key) => {
    const value = context[key];
    return value === undefined || value === null ? '' : String(value);
  });
}

function emitChatResponse(message) {
  console.log(`🤖 [CMD] ${message}`);
  if (ioRef) {
    ioRef.emit('chatResponse', { message, timestamp: Date.now() });
  }
}

async function broadcastNowPlaying() {
  if (!ioRef) return;
  try {
    const track = await getCurrentTrack();
    const payload = track || { isPlaying: false };
    ioRef.emit('nowPlaying', payload);
    ioRef.of('/overlay').emit('nowPlaying', payload);
  } catch {
    // Ignore broadcast failures
  }
}

function emitAlert(alertEvent) {
  if (!ioRef) {
    return;
  }

  ioRef.emit('alert', alertEvent);
  ioRef.of('/overlay').emit('alert', alertEvent);
}

function createAlertEvent(eventType, data, alertConfig, meta = {}) {
  const config = getConfig();
  const templateContext = buildTemplateContext(eventType, data);

  return {
    id: `${eventType}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: eventType,
    timestamp: Date.now(),
    user: templateContext.user,
    title: applyTemplate(
      alertConfig.titleTemplate,
      templateContext,
      getDefaultAlertTitle(eventType)
    ),
    message: applyTemplate(
      alertConfig.messageTemplate,
      templateContext,
      getDefaultAlertMessage(eventType, data)
    ),
    templateContext,
    data,
    meta,
    ...(data.prueba ? { prueba: true } : {}),
    config: {
      sound: alertConfig.sound,
      volume: alertConfig.volume,
      duration: alertConfig.duration,
      animation: alertConfig.animation,
      showOverlay: alertConfig.showOverlay,
      tts: alertConfig.tts,
      presetId: config.overlay?.defaultPresetId || null,
    },
  };
}

const normalizeUser = (u) => String(u ?? '').trim().replace(/^@/, '').toLowerCase();

// ¿Puede este usuario usar el comando de música `key` (request/play/skip/nowPlaying)?
// Debe estar encendido y el usuario entrar por grupo (todos/mods/subs/...) o por
// estar en la lista de usuarios permitidos.
function canUseMusicCommand(data, key) {
  const cmd = getConfig().musicCommands?.[key];
  if (!cmd?.enabled) return false;

  const uid = normalizeUser(data.uniqueId);
  if (uid && (cmd.allowedUsers || []).some((u) => normalizeUser(u) === uid)) return true;

  return passesTTSAudience(data, cmd.audience);
}

async function processChatCommand(data) {
  const comment = (data.comment || '').trim();
  if (!comment.startsWith('!')) return false;

  const userId = data.uniqueId || 'unknown';
  const parts = comment.split(' ');
  const command = parts[0].toLowerCase();
  const args = parts.slice(1).join(' ');

  if (isOnCooldown(userId)) return true;

  switch (command) {
    // Peticiones de la audiencia: añade a la cola de Spotify sin cortar la
    // canción actual. Un pedido por usuario cada `cooldownSec` segundos.
    case '!pedir':
    case '!sr': {
      if (!canUseMusicCommand(data, 'request')) {
        emitChatResponse(`@${userId} no tiene permiso para pedir canciones (${command})`);
        return true;
      }

      if (!args) {
        emitChatResponse(`@${userId} usa: !pedir <nombre de canción>`);
        return true;
      }

      if (!getSpotifyStatus().isConnected) {
        emitChatResponse(`@${userId} Spotify no está conectado`);
        return true;
      }

      const requestCooldownMs = Math.max(0, Number(getConfig().musicCommands?.request?.cooldownSec ?? 30)) * 1000;
      const lastRequest = songRequestCooldown.get(userId);
      if (lastRequest && Date.now() - lastRequest < requestCooldownMs) {
        const wait = Math.ceil((requestCooldownMs - (Date.now() - lastRequest)) / 1000);
        emitChatResponse(`@${userId} espera ${wait}s para pedir otra canción`);
        return true;
      }

      try {
        const track = await searchAndQueue(args);
        if (!track) {
          emitChatResponse(`@${userId} no encontró: ${args}`);
        } else if (track.error) {
          emitChatResponse(`@${userId} no se pudo añadir: falla el Spotify del streamer (sin dispositivo activo o sin Premium)`);
        } else {
          songRequestCooldown.set(userId, Date.now());
          emitChatResponse(`@${userId} añadió a la cola: ${track.name} - ${track.artist}`);
        }
      } catch {
        emitChatResponse(`@${userId} no pudo añadir la canción`);
      }
      return true;
    }

    case '!play':
    case '!reproducir': {
      if (!canUseMusicCommand(data, 'play')) {
        emitChatResponse(`@${userId} no tiene permiso para usar ${command}`);
        return true;
      }

      if (!args) {
        emitChatResponse(`@${userId} usa: !play <nombre de canción>`);
        return true;
      }

      const status = getSpotifyStatus();
      if (!status.isConnected) {
        emitChatResponse(`@${userId} Spotify no está conectado`);
        return true;
      }

      try {
        const track = await searchAndPlay(args);
        if (track?.error) {
          emitChatResponse(`@${userId} no se pudo reproducir: falla el Spotify del streamer (sin dispositivo activo o sin Premium)`);
        } else if (track) {
          emitChatResponse(`@${userId} puso: ${track.name} - ${track.artist}`);
          broadcastNowPlaying();
        } else {
          emitChatResponse(`@${userId} no encontró: ${args}`);
        }
      } catch {
        emitChatResponse(`@${userId} no pudo reproducir la canción`);
      }
      return true;
    }

    case '!song':
    case '!cancion':
    case '!np': {
      if (!canUseMusicCommand(data, 'nowPlaying')) return true;

      const status = getSpotifyStatus();
      if (!status.isConnected) {
        emitChatResponse(`@${userId} Spotify no está conectado`);
        return true;
      }

      const current = await getCurrentTrack();
      if (current && current.isPlaying) {
        emitChatResponse(`Ahora suena: ${current.name} - ${current.artist}`);
      } else {
        emitChatResponse('No hay música reproduciéndose');
      }
      return true;
    }

    case '!skip':
    case '!saltar': {
      if (!canUseMusicCommand(data, 'skip')) {
        emitChatResponse(`@${userId} no tiene permiso para usar ${command}`);
        return true;
      }

      const status = getSpotifyStatus();
      if (!status.isConnected) {
        emitChatResponse(`@${userId} Spotify no está conectado`);
        return true;
      }

      const next = await skipTrack();
      if (next) {
        emitChatResponse(`@${userId} saltó la canción -> ${next.name || 'siguiente'}`);
        broadcastNowPlaying();
      }
      return true;
    }

    default:
      return false;
  }
}

export function processEvent(eventType, data) {
  const config = getConfig();
  const alertConfig = config.alerts[eventType] || {};
  const userId = data.uniqueId || data.user?.uniqueId || 'unknown';

  if (eventType === 'chat') {
    processChatCommand(data).catch(() => {});
  }

  // Filtro de spam: SOLO comentarios (y su voz). Antes contaba cualquier
  // evento, así que alguien que mandaba muchos likes y luego un Galaxy se
  // quedaba sin alerta y el regalo no sumaba.
  if (eventType === 'chat' && config.tts.filterSpam && isSpamming(userId)) {
    console.log(`Spam filtered: ${userId}`);
    return;
  }

  if (eventType === 'chat' && containsBlockedWords(data.comment, config.tts.blockedWords)) {
    console.log(`Blocked word detected from ${userId}`);
    return;
  }

  dispatchWebhooks(eventType, data, {
    receivedAt: Date.now(),
  }).catch((err) => {
    console.warn(`Error enviando webhooks para ${eventType}:`, err.message);
  });

  // Lo simulado (prueba: true) no sube las metas.
  if (!data.prueba) syncGoalProgress(eventType, data);

  // Puente Bedrock Box: dispara comandos de Minecraft segun los gifts/eventos.
  // Va antes del check de alertas para que los comandos corran aunque la alerta
  // visual este apagada.
  handleMinecraftActions(eventType, data).catch((err) => {
    console.warn('Error en acciones de Minecraft:', err.message);
  });

  // Juegos externos: traduce el evento en llamadas a los webhooks locales del
  // juego (League of Monsters y compañía). Va antes del check de alertas para
  // que el juego reaccione aunque la alerta visual esté apagada.
  handleGameActions(eventType, data).catch((err) => {
    console.warn('Error en acciones de juego:', err.message);
  });

  // Avatar Battle: traduce gifts/likes en acciones del juego (overlay web).
  try {
    handleAvatarBattle(eventType, data);
  } catch (err) {
    console.warn('Error en Avatar Battle:', err.message);
  }

  // Alertas visuales (imagen/GIF + sonido + texto) por evento.
  try {
    handleAlertEvent(eventType, data);
  } catch (err) {
    console.warn('Error en alertas visuales:', err.message);
  }

  // Entradas de Superfans (video + música por usuario al entrar/suscribirse).
  try {
    handleEntranceEvent(eventType, data);
  } catch (err) {
    console.warn('Error en entradas de superfans:', err.message);
  }

  if (!alertConfig.enabled) {
    if (eventType === 'chat') console.log('🔇 [TTS] alerta de chat desactivada en la config');
    return;
  }

  if (eventType === 'gift' && alertConfig.minDiamonds > 0) {
    const diamonds = data.diamondCount || 0;
    if (diamonds < alertConfig.minDiamonds) return;
  }

  const alertEvent = createAlertEvent(eventType, data, alertConfig);
  eventQueue.push(alertEvent);
  if (eventQueue.length > MAX_RECENT_ALERTS) eventQueue.shift();
  emitAlert(alertEvent);

  if (alertConfig.tts && config.tts.enabled) {
    const ttsEvent = buildTTSEvent(eventType, data, config.tts);
    if (ttsEvent && ioRef) {
      ioRef.emit('tts', ttsEvent);
      if (eventType === 'chat') console.log(`🔊 [TTS] ${data.platform || 'tiktok'} ${userId}: ${ttsEvent.text}`);
    } else if (eventType === 'chat') {
      console.log(`🔇 [TTS] omitido (${data.platform || 'tiktok'} ${userId}): comando, filtro de audiencia o texto vacío`);
    }
  }
}

// ¿El autor del comentario entra en el filtro de audiencia del lector de chat?
// Si `everyone` está activo (o no hay config) se lee a cualquiera; en caso
// contrario solo se lee a los grupos marcados. `fansClub` = insignia de fan
// ("quiéreme", topFanLevel > 0).
function passesTTSAudience(data, audience) {
  if (!audience || audience.everyone) return true;
  if (audience.moderators && data.isModerator) return true;
  if (audience.subscribers && data.isSubscriber) return true;
  if (audience.followers && ((data.followRole ?? 0) > 0 || data.isFollower)) return true;
  if (audience.fansClub && ((data.topFanLevel ?? 0) > 0 || data.fansClub)) return true;
  return false;
}

function buildTTSEvent(eventType, data, ttsConfig) {
  let text = '';
  const useSpanishList = ttsConfig.useSpanishList !== false;
  // El nombre también se revisa (tus palabras y la lista en español): si trae
  // algo bloqueado, la voz no lo dice.
  const nameOk = !isBlocked(data.uniqueId, { blockedWords: ttsConfig.blockedWords, useSpanishList });
  const sayName = ttsConfig.readUsername && nameOk;

  switch (eventType) {
    case 'chat': {
      if ((data.comment || '').startsWith('!')) return null;
      if (!passesTTSAudience(data, ttsConfig.audience)) return null;
      // Sin enlaces y sin risas eternas; si no queda nada, no se lee.
      const comment = cleanForSpeech(data.comment);
      if (!comment) return null;
      if (useSpanishList && hasSpanishBlocked(comment)) return null;
      text = sayName ? `${data.uniqueId} dice: ${comment}` : comment;
      break;
    }
    case 'gift': {
      const count = data.repeatCount || 1;
      const giftName = data.giftName || 'regalo';
      const each = Number(data.diamondCount);
      const totalCoins = Number.isFinite(each) ? each * count : 0;
      let giftPart = `${count} ${giftName}`;
      if (totalCoins > 0) {
        giftPart += `, ${totalCoins} ${totalCoins === 1 ? 'moneda' : 'monedas'}`;
      }
      text = sayName ? `${data.uniqueId} envió ${giftPart}` : giftPart;
      break;
    }
    case 'follow':
      if (!nameOk) return null;
      text = `${data.uniqueId} te está siguiendo`;
      break;
    case 'share':
      if (!nameOk) return null;
      text = `${data.uniqueId} compartió el directo`;
      break;
    default:
      return null;
  }

  // Recorta sin partir palabras (antes agregaba «...»).
  text = cutToLength(text, ttsConfig.maxLength);
  if (!text) return null;

  return {
    id: `tts_${Date.now()}`,
    text,
    voice: ttsConfig.voice,
    rate: ttsConfig.rate,
    pitch: ttsConfig.pitch,
    volume: ttsConfig.volume,
    priority: eventType === 'gift' ? 1 : 0,
    ...(data.prueba ? { prueba: true } : {}),
  };
}

export function emitPreviewAlert(eventType) {
  const config = getConfig();
  const alertConfig = config.alerts[eventType];

  if (!alertConfig) {
    throw new Error('Tipo de alerta no soportado');
  }

  const previewEvent = createAlertEvent(
    eventType,
    PREVIEW_EVENT_DATA[eventType] || { uniqueId: 'streamsync_preview' },
    {
      ...alertConfig,
      enabled: true,
      showOverlay: true,
    },
    { preview: true }
  );

  emitAlert(previewEvent);
  return previewEvent;
}

export function getEventQueue() {
  return [...eventQueue];
}

export function clearEventQueue() {
  eventQueue = [];
}

// Progreso de las metas ({ likes, followers, gifts, diamonds }), para
// guardarlo con el LIVE y recuperarlo después de una caída.
export function getGoalProgress() {
  const goals = getConfig().goals || {};
  return Object.fromEntries(Object.entries(goals).map(([key, goal]) => [key, Number(goal?.current) || 0]));
}

export function setGoalProgress(values = {}) {
  const goals = getConfig().goals || {};
  for (const [key, value] of Object.entries(values || {})) {
    if (goals[key]) goals[key].current = Number(value) || 0;
  }
  emitGoalProgress(goals);
}

export function resetGoalProgress() {
  const config = getConfig();

  for (const goal of Object.values(config.goals || {})) {
    goal.current = 0;
  }

  emitGoalProgress(config.goals || {});
}

export function startSpotifyBroadcast() {
  setInterval(async () => {
    const status = getSpotifyStatus();
    if (status.isConnected) {
      await broadcastNowPlaying();
    }
  }, 5000).unref?.(); // el servidor ya mantiene viva la app; esto no
}

// unref(): esta limpieza no debe mantener vivo el proceso por sí sola.
setInterval(() => {
  const now = Date.now();

  for (const [userId, tracker] of spamTracker) {
    if (now - tracker.lastTime > SPAM_WINDOW * 2) {
      spamTracker.delete(userId);
    }
  }

  for (const [userId, time] of commandCooldown) {
    if (now - time > COMMAND_COOLDOWN * 2) {
      commandCooldown.delete(userId);
    }
  }
}, 30000).unref?.();
