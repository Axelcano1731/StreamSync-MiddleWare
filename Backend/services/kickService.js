// services/kickService.js
//
// Conexión al chat de Kick, en paralelo a la de TikTok.
//
// POR QUÉ NO SE USA LA API OFICIAL: Kick sí tiene API pública y gratuita, pero
// los eventos en tiempo real son SOLO por webhooks, es decir, Kick llama a una
// URL pública tuya. StreamSync vive en 127.0.0.1 sin túnel (ver overlays), así
// que eso obligaría a reabrir un túnel. En su lugar se usa el mismo Pusher que
// mueve el chat de la web de Kick: es una conexión SALIENTE, funciona detrás del
// router sin exponer nada, igual que tiktok-live-connector.
//
// CONTRAPARTIDA: es ingeniería inversa sobre lo que usa su web, no un contrato
// estable. Si Kick cambia el key de Pusher o el nombre de los eventos, esto deja
// de recibir y hay que actualizarlo. Por eso los eventos desconocidos se loguean
// (una vez cada uno) en lugar de descartarse en silencio.
//
// DEPENDENCIAS: ninguna nueva. `ws` ya viene con socket.io, y la búsqueda del
// canal usa la pila de red de Chromium que Electron ya trae.
import { EventEmitter } from 'events';
import { execFile } from 'child_process';
import WebSocket from 'ws';

// Kick ya no usa una clave de Pusher fija: su web la pide al conectar a
// /v1/realtime/channels/{id}/chat/connection (puede rotar de clave/cluster).
// Estos valores son solo el último respaldo si esa petición falla.
const FALLBACK_PUSHER = { appKey: '32cbd69e4b950bf97679', cluster: 'us2' };
const REALTIME_BASES = ['https://web.kick.com/api', 'https://web.kick.com', 'https://kick.com/api'];

function pusherUrl({ appKey, cluster }) {
  return `wss://ws-${cluster}.pusher.com/app/${appKey}?protocol=7&client=js&version=8.4.0&flash=false`;
}

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

let connection = null;
let currentChannel = null;

// ======================
// Búsqueda del canal
// ======================
// Cloudflare bloquea el fetch de Node por huella TLS (da 403 aunque las
// cabeceras sean perfectas), pero deja pasar a Chromium y a curl. Se intenta en
// ese orden y se usa el primero que responda.
async function getElectronNet() {
  try {
    const electron = await import('electron');
    const net = electron?.net ?? electron?.default?.net;
    // Con ELECTRON_RUN_AS_NODE el import devuelve la ruta del binario, no la API.
    return typeof net?.fetch === 'function' ? net : null;
  } catch {
    return null;
  }
}

function curlJson(url) {
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-s', '--max-time', '20', '-H', `User-Agent: ${UA}`, '-H', 'Accept: application/json', url],
      { maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('respuesta no es JSON'));
        }
      }
    );
  });
}

export async function fetchChannelInfo(slug) {
  try {
    return await fetchChannelInfoExact(slug);
  } catch (err) {
    // Kick guarda los slugs con guiones (axelg-p) aunque el nombre visible lleve
    // guion bajo (AxelG_P). Si no existe tal cual, se reintenta con guiones.
    const alt = String(slug || '').replace(/_/g, '-');
    if (alt !== slug && /no existe/.test(err.message)) return fetchChannelInfoExact(alt);
    throw err;
  }
}

async function fetchChannelInfoExact(slug) {
  const clean = String(slug || '').trim().replace(/^@/, '').toLowerCase();
  if (!clean) throw new Error('Falta el nombre del canal de Kick');
  const url = `https://kick.com/api/v2/channels/${encodeURIComponent(clean)}`;

  const net = await getElectronNet();
  if (net) {
    const r = await net.fetch(url, { headers: { Accept: 'application/json', 'User-Agent': UA } });
    if (r.status === 404) throw new Error(`El canal de Kick "${clean}" no existe`);
    if (r.ok) return r.json();
    console.warn(`⚠️ Kick: net.fetch devolvió ${r.status}, probando con curl...`);
  }

  try {
    const data = await curlJson(url);
    if (data?.id) return data;
    throw new Error('sin datos de canal');
  } catch (err) {
    throw new Error(
      `No se pudo consultar el canal de Kick "${clean}" (Cloudflare bloquea a Node; ` +
        `hace falta Electron o curl). Detalle: ${err.message}`
    );
  }
}

function curlPostJson(url, body) {
  return new Promise((resolve, reject) => {
    execFile(
      'curl',
      ['-s', '--max-time', '20', '-X', 'POST', '-H', `User-Agent: ${UA}`, '-H', 'Accept: application/json',
        '-H', 'Content-Type: application/json', '-d', JSON.stringify(body), url],
      { maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err) return reject(err);
        try { resolve(JSON.parse(stdout)); } catch { reject(new Error('respuesta no es JSON')); }
      }
    );
  });
}

// Pide a Kick las credenciales de tiempo real del chat. Devuelve
// { appKey, cluster } de Pusher, o lanza si Kick solo ofrece otro proveedor.
export async function fetchRealtimeConfig(channelId) {
  const body = {
    client: { id: `streamsync-${Math.random().toString(36).slice(2, 10)}`, type: 'web' },
    capabilities: { accepted_providers: [{ provider: 'pusher' }] },
  };
  const net = await getElectronNet();
  let lastErr = null;

  for (const base of REALTIME_BASES) {
    const url = `${base}/v1/realtime/channels/${channelId}/chat/connection`;
    try {
      let json = null;
      if (net) {
        const r = await net.fetch(url, {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': UA },
          body: JSON.stringify(body),
        });
        if (r.ok) json = await r.json();
        else lastErr = new Error(`${url} -> ${r.status}`);
      }
      if (!json) json = await curlPostJson(url, body);

      const payload = json?.data ?? json;
      const conns = Array.isArray(payload?.connections) ? payload.connections : [];
      const pusher = conns.find((c) => c?.provider === 'pusher' && c?.credentials?.app_key && c?.credentials?.cluster);
      if (pusher) {
        console.log(`🟢 [KICK] credenciales en vivo (${base}) cluster=${pusher.credentials.cluster}`);
        return { appKey: pusher.credentials.app_key, cluster: pusher.credentials.cluster };
      }
      lastErr = new Error(`${url}: respuesta sin proveedor pusher (${JSON.stringify(json).slice(0, 200)})`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('no se obtuvieron credenciales de Kick');
}

// ======================
// Conexión al chat
// ======================
export class KickConnection extends EventEmitter {
  constructor(slug) {
    super();
    this.slug = String(slug || '').trim().replace(/^@/, '').toLowerCase();
    this.ws = null;
    this.info = null;
    this.chatroomId = null;
    this.closedByUser = false;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.unknownEvents = new Set();
  }

  async connect() {
    this.info = await fetchChannelInfo(this.slug);
    this.chatroomId = this.info?.chatroom?.id;
    if (!this.chatroomId) throw new Error(`El canal "${this.slug}" no expone chatroom`);
    try {
      this.pusher = await fetchRealtimeConfig(this.info.id);
    } catch (err) {
      console.warn(`⚠️ [KICK] no se pudieron pedir credenciales (${err.message}); uso las de respaldo`);
      this.pusher = FALLBACK_PUSHER;
    }
    this._open();
    return {
      channelId: this.info.id,
      chatroomId: this.chatroomId,
      username: this.info?.user?.username || this.slug,
      isLive: !!this.info?.livestream?.is_live,
      viewers: this.info?.livestream?.viewer_count ?? 0,
    };
  }

  _open() {
    this.ws = new WebSocket(pusherUrl(this.pusher || FALLBACK_PUSHER));

    this.ws.on('open', () => {
      this.reconnectAttempts = 0;
    });

    this.ws.on('message', (raw) => this._onMessage(raw));

    this.ws.on('error', (err) => {
      this.emit('error', err);
    });

    this.ws.on('close', () => {
      if (this.closedByUser) return;
      this.emit('disconnected');
      this._scheduleReconnect();
    });
  }

  _scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    // Espera creciente hasta 30s para no martillear si Kick está caído.
    const delay = Math.min(30000, 2000 * 2 ** this.reconnectAttempts++);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.closedByUser) return;
      console.log(`♻️ Kick: reintentando conexión con ${this.slug}...`);
      this._open();
    }, delay);
  }

  _send(obj) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
  }

  _subscribe(channel) {
    this._send({ event: 'pusher:subscribe', data: { auth: '', channel } });
  }

  _onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.event === 'pusher:connection_established') {
      this._subscribe(`chatrooms.${this.chatroomId}.v2`);
      this._subscribe(`channel.${this.info.id}`);
      this.emit('connected', { slug: this.slug, chatroomId: this.chatroomId });
      return;
    }

    // Pusher exige responder al ping o cierra la conexión por inactividad.
    if (msg.event === 'pusher:ping') {
      this._send({ event: 'pusher:pong', data: {} });
      return;
    }

    if (msg.event === 'pusher:error') {
      this.emit('error', new Error(`Pusher: ${JSON.stringify(msg.data)}`));
      return;
    }

    if (msg.event === 'pusher_internal:subscription_succeeded') return;

    const name = String(msg.event || '').replace(/^App\\Events\\/, '');
    let data = msg.data;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        /* algunos eventos vienen como string plano */
      }
    }

    this.emit('raw', name, data);

    switch (name) {
      case 'ChatMessageEvent':
        this.emit('chat', data);
        break;
      case 'SubscriptionEvent':
        this.emit('subscription', data);
        break;
      case 'GiftedSubscriptionsEvent':
        this.emit('giftedSubscriptions', data);
        break;
      case 'StreamerIsLive':
        this.emit('live', data);
        break;
      case 'StopStreamBroadcast':
        this.emit('offline', data);
        break;
      case 'FollowersUpdated':
        this.emit('followersUpdated', data);
        break;
      case 'MessageDeletedEvent':
      case 'UserBannedEvent':
      case 'UserUnbannedEvent':
      case 'ChatroomClearEvent':
      case 'PinnedMessageCreatedEvent':
      case 'PinnedMessageDeletedEvent':
      case 'ChatroomUpdatedEvent':
      case 'PollUpdateEvent':
      case 'PollDeleteEvent':
        break; // conocidos pero sin uso todavía
      default:
        // Solo una vez por nombre: si Kick añade eventos, quedan a la vista sin
        // llenar el log.
        if (!this.unknownEvents.has(name)) {
          this.unknownEvents.add(name);
          console.log(`🟢 [KICK] evento no mapeado: ${name}`);
        }
    }
  }

  disconnect() {
    this.closedByUser = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      this.ws?.close();
    } catch {
      /* noop */
    }
    this.ws = null;
  }
}

// ======================
// Gestión de la conexión activa (mismo patrón que tiktokService)
// ======================
export function getKickConnection() {
  return connection;
}

export function getKickChannel() {
  return currentChannel;
}

export function setKickConnection(conn, channel) {
  connection = conn;
  currentChannel = channel;
}

export function disconnectKick() {
  if (connection) {
    console.log(`❌ Cerrando conexión de Kick con ${currentChannel}`);
    connection.disconnect();
    connection = null;
    currentChannel = null;
  }
}
