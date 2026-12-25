// config/alertConfig.js
import { readJson, writeJson, addNotice } from './storage.js';

const CONFIG_NAME = 'alertConfig.json';

function createOverlayPreset({
  id,
  name,
  description,
  accentColor = '#7c3aed',
  theme = 'dark',
  backgroundStyle = 'glass',
  position = 'top-right',
  maxAlerts = 3,
  showChatBox = true,
  showGoalTracker = true,
  width = 1920,
  height = 1080,
} = {}) {
  return {
    id,
    name,
    description,
    accentColor,
    theme,
    backgroundStyle,
    position,
    maxAlerts,
    showChatBox,
    showGoalTracker,
    width,
    height,
    chatPlacement: 'bottom-left',
    goalPlacement: 'bottom-center',
  };
}

// Default alert configuration
const DEFAULT_CONFIG = {
  // Conexión con TikTok: usuario guardado y "Conectar sola" (al abrir la app).
  tiktok: {
    username: '',
    autoConnect: true,
  },
  alerts: {
    gift: {
      enabled: true,
      sound: null,
      volume: 0.8,
      duration: 5000,
      animation: 'slideIn',
      minDiamonds: 1,
      showOverlay: true,
      tts: false,
      titleTemplate: 'Nuevo regalo',
      messageTemplate: '{user} envio {repeatCount}x {giftName}',
    },
    follow: {
      enabled: true,
      sound: null,
      volume: 0.6,
      duration: 3000,
      animation: 'fadeIn',
      showOverlay: true,
      tts: false,
      titleTemplate: 'Nuevo seguidor',
      messageTemplate: '{user} empezo a seguirte',
    },
    share: {
      enabled: true,
      sound: null,
      volume: 0.5,
      duration: 3000,
      animation: 'fadeIn',
      showOverlay: true,
      tts: false,
      titleTemplate: 'Directo compartido',
      messageTemplate: '{user} compartio tu live',
    },
    chat: {
      enabled: true,
      sound: null,
      volume: 0.5,
      duration: 0,
      animation: 'none',
      showOverlay: false,
      tts: true,
      titleTemplate: 'Nuevo comentario',
      messageTemplate: '{user}: {comment}',
    },
    like: {
      enabled: true,
      sound: null,
      volume: 0.3,
      duration: 2000,
      animation: 'pop',
      showOverlay: false,
      tts: false,
      titleTemplate: 'Likes en vivo',
      messageTemplate: '{user} envio {likeCount} likes',
    },
    memberJoin: {
      enabled: false,
      sound: null,
      volume: 0.3,
      duration: 2000,
      animation: 'fadeIn',
      showOverlay: false,
      tts: false,
      titleTemplate: 'Nuevo viewer',
      messageTemplate: '{user} se unio al directo',
    },
  },
  tts: {
    enabled: true,
    voice: null,
    rate: 1.0,
    pitch: 1.0,
    volume: 0.8,
    maxLength: 200,
    filterSpam: true,
    blockedWords: [],
    // Lista inicial de insultos en español (solo calla la voz). Ver ttsText.js.
    useSpanishList: true,
    readUsername: true,
    queueMode: 'fifo',
    // Filtro de audiencia para la lectura de comentarios (chat).
    // Si `everyone` está activo se lee a cualquiera; si no, solo a los grupos
    // marcados. `fansClub` = insignia de fan / "quiéreme" (topFanLevel > 0).
    audience: {
      everyone: true,
      moderators: false,
      subscribers: false,
      followers: false,
      fansClub: false,
    },
  },
  // Comandos de música del chat (Spotify). Cada comando tiene su propio permiso:
  // `enabled` lo enciende/apaga; entra quien cumpla `audience` (todos o grupos)
  // O esté en `allowedUsers` (lista de @usuarios, sin distinguir mayúsculas).
  musicCommands: {
    // !pedir / !sr — añade a la cola sin cortar lo que suena.
    request: {
      enabled: true,
      cooldownSec: 30,
      audience: { everyone: true, moderators: false, subscribers: false, followers: false, fansClub: false },
      allowedUsers: [],
    },
    // !play — reproduce YA (corta la canción actual). Apagado por defecto.
    play: {
      enabled: false,
      audience: { everyone: false, moderators: true, subscribers: false, followers: false, fansClub: false },
      allowedUsers: [],
    },
    // !skip — salta la canción. Apagado por defecto.
    skip: {
      enabled: false,
      audience: { everyone: false, moderators: true, subscribers: false, followers: false, fansClub: false },
      allowedUsers: [],
    },
    // !song / !np — muestra qué suena.
    nowPlaying: {
      enabled: true,
      audience: { everyone: true, moderators: false, subscribers: false, followers: false, fansClub: false },
      allowedUsers: [],
    },
  },
  overlay: {
    position: 'top-right',
    maxAlerts: 3,
    theme: 'dark',
    customCSS: '',
    defaultPresetId: 'overlay-main',
    presets: [
      createOverlayPreset({
        id: 'overlay-main',
        name: 'Overlay Principal',
        description: 'Alertas, chat y metas en una sola escena.',
        accentColor: '#7c3aed',
        backgroundStyle: 'glass',
        position: 'top-right',
        maxAlerts: 3,
        showChatBox: true,
        showGoalTracker: true,
      }),
      createOverlayPreset({
        id: 'overlay-compact',
        name: 'Overlay Compacto',
        description: 'Solo alertas rapidas para escenas mas cargadas.',
        accentColor: '#ec4899',
        backgroundStyle: 'solid',
        position: 'top-right',
        maxAlerts: 2,
        showChatBox: false,
        showGoalTracker: false,
        width: 1280,
        height: 720,
      }),
    ],
  },
  goals: {
    likes: { target: 0, current: 0, enabled: false },
    followers: { target: 0, current: 0, enabled: false },
    gifts: { target: 0, current: 0, enabled: false },
    diamonds: { target: 0, current: 0, enabled: false },
  },
  webhooks: {
    timeoutMs: 8000,
    items: [],
  },
  minecraft: {
    minecraftVersion: '1.21',
    javaPath: 'java',
    serverJar: '',
    serverDirectory: '',
    minMemoryMb: 2048,
    maxMemoryMb: 4096,
    port: 25565,
    autoAcceptEula: false,
    startupArgs: '',
  },
  minecraftActions: {
    enabled: false,
    rules: [],
  },
  avatarBattle: {
    enabled: true,
    likesBuff: true,
    likesPerBuff: 50,
    rules: {
      byId: {},
      byName: {
        rose: { type: 'avatar', hp: 80, power: 8, weapon: 'fist', tint: '#ff5fa2', scaleWithCombo: true },
        heart: { type: 'effect', effect: 'heal', target: 'A', intensity: 1 },
      },
      byTier: [
        { minDiamonds: 1, action: { type: 'avatar', hp: 80, power: 8, weapon: 'fist', scaleWithCombo: true } },
        { minDiamonds: 5, action: { type: 'avatar', hp: 120, power: 15, weapon: 'sword' } },
        { minDiamonds: 50, action: { type: 'avatar', hp: 200, power: 30, weapon: 'hammer' } },
        { minDiamonds: 100, action: { type: 'effect', effect: 'meteor', target: 'all', intensity: 1 } },
      ],
      default: { type: 'avatar', hp: 80, power: 8, weapon: 'fist' },
    },
  },
  vsBattle: {
    enabled: true,
    title: 'VS Battle',
    by: 'diamonds', // 'diamonds' = suma monedas/diamantes del regalo · 'count' = suma el combo
    // Marcador de rondas ganadas por cada lado ("Win a / b"). Se ajusta a mano
    // desde el dashboard y se persiste aquí.
    wins: { a: 0, b: 0 },
    sideA: {
      label: 'Rosa',
      color: '#5ad7ff',
      // gifts: lista de regalos que suman a este lado. Cada uno: { id, name, image }.
      // Se asignan desde el dashboard (pestaña Overlays › VS Battle).
      gifts: [{ id: null, name: 'Rose', image: null }],
    },
    sideB: {
      label: 'GG',
      color: '#ff5da6',
      gifts: [{ id: null, name: 'GG', image: null }],
    },
  },
};

let currentConfig = null;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deepMerge(base, override) {
  if (Array.isArray(base)) {
    return Array.isArray(override) ? [...override] : [...base];
  }

  if (!isPlainObject(base)) {
    return override === undefined ? base : override;
  }

  const result = { ...base };

  if (!isPlainObject(override)) {
    return result;
  }

  for (const [key, value] of Object.entries(override)) {
    if (Array.isArray(value)) {
      result[key] = [...value];
      continue;
    }

    if (isPlainObject(value) && isPlainObject(base[key])) {
      result[key] = deepMerge(base[key], value);
      continue;
    }

    result[key] = value;
  }

  return result;
}

function normalizeConfig(config) {
  const normalized = deepMerge(DEFAULT_CONFIG, config || {});

  if (!Array.isArray(normalized.overlay?.presets) || normalized.overlay.presets.length === 0) {
    normalized.overlay.presets = [...DEFAULT_CONFIG.overlay.presets];
  }

  if (!normalized.overlay.defaultPresetId) {
    normalized.overlay.defaultPresetId = normalized.overlay.presets[0]?.id || 'overlay-main';
  }

  if (!Array.isArray(normalized.webhooks?.items)) {
    normalized.webhooks.items = [];
  }

  // Los sonidos "default_*.mp3" nunca existieron (esas alertas no sonaban):
  // se quita la referencia. Los sonidos elegidos por la persona no se tocan.
  for (const alert of Object.values(normalized.alerts || {})) {
    if (typeof alert?.sound === 'string' && /^default_[a-z]+\.mp3$/i.test(alert.sound)) {
      alert.sound = null;
    }
  }

  return normalized;
}

// Lee los ajustes. Si el archivo está dañado, storage.readJson recupera la
// última copia buena y avisa en pantalla.
export function loadConfig() {
  const raw = readJson(CONFIG_NAME, null);
  currentConfig = normalizeConfig(raw || DEFAULT_CONFIG);
  if (!raw) {
    try {
      writeJson(CONFIG_NAME, currentConfig);
    } catch (err) {
      addNotice('error', err.message);
    }
  }
  return currentConfig;
}

// Guarda los ajustes. Si no se puede, lanza el error con el motivo en español
// para que el panel lo muestre.
export function saveConfig(config) {
  currentConfig = normalizeConfig(config);
  writeJson(CONFIG_NAME, currentConfig);
  console.log('💾 Ajustes guardados');
}

export function getConfig() {
  if (!currentConfig) return loadConfig();
  return currentConfig;
}

// Cambia las metas (activar, objetivo) SIN tocar el progreso: el panel manda
// el "progreso actual" que tenía en pantalla, que puede estar atrasado, y
// antes eso podía borrar lo sumado en el LIVE.
export function updateGoals(goalsConfig = {}) {
  const clean = {};
  for (const [key, goal] of Object.entries(goalsConfig || {})) {
    if (!goal || typeof goal !== 'object') continue;
    const { current, ...rest } = goal;
    clean[key] = rest;
  }
  return updateConfig('goals', clean);
}

export function updateConfig(section, data) {
  const config = getConfig();
  config[section] = deepMerge(config[section], data);
  saveConfig(config);
  return config;
}

export { DEFAULT_CONFIG, createOverlayPreset, normalizeConfig };
