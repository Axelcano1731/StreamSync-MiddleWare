// services/access.js
//
// Quién puede hablar con StreamSync:
// - Solo este equipo. El servidor escucha en 127.0.0.1 (y ::1), y además se
//   revisa la cabecera Host, para que una página de internet no pueda
//   "hacerse pasar" por localhost (ataque de DNS rebinding).
// - Escuchar (overlays, Streamlabs, el chat...): cualquiera de este equipo.
// - Mandar (cambiar ajustes, conectar, arrancar Minecraft...): solo quien
//   tenga la clave que la app crea al abrir (el panel la recibe al cargarse)
//   o las páginas del propio servidor (http://localhost:3000/...).
import crypto from 'crypto';

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
// Puerto del panel en modo desarrollo (Vite).
const DEV_PORTS = new Set(['5173', '4173']);

let state = {
  controlKey: crypto.randomBytes(24).toString('hex'),
  trustDevOrigins: false,
  port: null,
};

export function configureAccess({ controlKey, trustDevOrigins } = {}) {
  state = {
    ...state,
    controlKey: controlKey || state.controlKey,
    trustDevOrigins: !!trustDevOrigins,
  };
}

// Se llama cuando el servidor ya escucha (en pruebas el puerto es al azar).
export function setAccessPort(port) {
  state.port = port == null ? null : String(port);
}

export function isLoopbackAddress(address) {
  if (!address) return false;
  const a = String(address).replace(/^::ffff:/, '');
  return a === '::1' || a.startsWith('127.');
}

// Cabecera Host: solo nombres de este equipo (el puerto da igual).
export function isAllowedHost(host) {
  if (!host) return false;
  let hostname;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
  return LOCAL_HOSTNAMES.has(hostname.toLowerCase());
}

function parseOrigin(origin) {
  try {
    const url = new URL(origin);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!LOCAL_HOSTNAMES.has(url.hostname.toLowerCase())) return null;
    return url;
  } catch {
    return null;
  }
}

// Páginas que pueden ESCUCHAR: las de este equipo, y las que no dicen de dónde
// vienen ("null" o file://, como el panel instalado o un HTML abierto a mano).
// OJO: Streamlabs y OBS cargan las fuentes de "archivo local" (por ejemplo
// tiktok-juego.html) con la dirección especial http://absolute/..., así que
// esas páginas llegan con ese origen y también deben poder escuchar.
const LOCAL_FILE_ORIGINS = new Set(['null', 'http://absolute']);

export function canListen(origin) {
  if (!origin) return true;
  if (isLocalFileOrigin(origin)) return true;
  return parseOrigin(origin) !== null;
}

// Página abierta desde un archivo (Streamlabs/OBS: http://absolute; navegador: null o file://).
export function isLocalFileOrigin(origin) {
  if (!origin) return false;
  const value = String(origin).toLowerCase();
  // La barra final se quita solo para comparar con la lista: "file://" sin
  // ella quedaría en "file:/" y no se reconocería.
  return LOCAL_FILE_ORIGINS.has(value.replace(/\/$/, '')) || value.startsWith('file://');
}

// Si se bloquea una página, se avisa en pantalla (una vez por página): si
// fuera una fuente tuya, lo ves enseguida y no en pleno directo.
const blockedOrigins = new Set();
export function noteBlockedOrigin(origin, notify) {
  const key = String(origin);
  if (blockedOrigins.has(key) || blockedOrigins.size >= 20) return;
  blockedOrigins.add(key);
  console.warn(`🔒 Conexión bloqueada desde ${key}`);
  notify?.(`StreamSync bloqueó una página de ${key}: solo atiende páginas de este equipo. Si es una de tus fuentes, usa http://localhost:3000.`);
}

// Las páginas del propio servidor (http://localhost:3000/overlay/..., etc.).
export function isOwnOrigin(origin) {
  const url = origin ? parseOrigin(origin) : null;
  if (!url || state.port == null) return false;
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return port === state.port;
}

// El panel en modo desarrollo (Vite) cuando la app no está instalada.
function isDevOrigin(origin) {
  if (!state.trustDevOrigins) return false;
  const url = origin ? parseOrigin(origin) : null;
  return !!url && DEV_PORTS.has(url.port);
}

function isValidKey(key) {
  if (typeof key !== 'string' || !key) return false;
  const a = Buffer.from(key);
  const b = Buffer.from(state.controlKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ¿Puede MANDAR (cambiar algo)?
export function canCommand({ origin, key } = {}) {
  return isValidKey(key) || isOwnOrigin(origin) || isDevOrigin(origin);
}

export const NO_PERMISSION = 'Sin permiso: esta conexión solo puede ver, no cambiar ajustes. Abre StreamSync desde la app.';
