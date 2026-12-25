// services/backend.js
//
// Dirección del servidor de StreamSync para todos los paneles. El puerto llega
// en la dirección del panel (?backendPort=...); si no viene, es el 3000.
// Se usa 127.0.0.1 (y no "localhost") porque TikTok LIVE Studio conecta de
// forma fiable por 127.0.0.1.
import { avisar } from "./avisos";

const params = new URLSearchParams(window.location.search);

export const BACKEND_PORT = params.get("backendPort") || "3000";
export const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;

// Clave para mandar cambios al servidor. La app la crea al abrir y la pasa en
// la dirección del panel (?key=...). Sin ella, el servidor deja ver pero no
// cambiar nada.
export const BACKEND_KEY = params.get("key") || "";

function isBackendUrl(url) {
  try {
    const u = new URL(url, window.location.href);
    return (
      ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
      u.port === String(BACKEND_PORT)
    );
  } catch {
    return false;
  }
}

// Peticiones que hacen algo pero no guardan ajustes (leer en voz alta,
// probar un juego, controlar Spotify): no muestran «Guardado».
const NOT_A_SAVE = [
  (path) => path.startsWith("/api/tts/"),
  (path) => path.startsWith("/api/spotify/"),
  (path) => path.endsWith("/test"),
  (path) => path.endsWith("/ping"),
  // Marcar como vistos los stickers nuevos (pasa solo al abrir la lista).
  (path) => path.endsWith("/library/seen"),
];

async function errorMessage(res) {
  try {
    const data = await res.clone().json();
    if (data?.error) return String(data.error);
  } catch {
    /* no era JSON */
  }
  return `No se pudo guardar (error ${res.status}).`;
}

// Todas las peticiones del panel al servidor pasan por aquí (así no hay que
// tocarlas una por una):
// - llevan la clave del panel;
// - si cambian algo, se ve «Guardado» o el error real en pantalla.
export function installBackendKey() {
  if (window.__streamsyncFetch) return;
  window.__streamsyncFetch = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input?.url;
    if (!isBackendUrl(url)) return original(input, init);
    const headers = new Headers(init.headers || (typeof input === "object" ? input.headers : undefined));
    if (BACKEND_KEY) headers.set("X-StreamSync-Key", BACKEND_KEY);
    const method = String(init.method || (typeof input === "object" ? input.method : "") || "GET").toUpperCase();
    const changes = !["GET", "HEAD", "OPTIONS"].includes(method);

    let res;
    try {
      res = await original(input, { ...init, headers });
    } catch (err) {
      if (changes) avisar("No se pudo guardar: StreamSync no responde.", "error", "err:sin-respuesta");
      throw err;
    }
    if (changes) {
      const path = new URL(url, window.location.href).pathname;
      if (!res.ok) {
        const message = await errorMessage(res);
        avisar(message, "error", `err:${message}`);
      } else if (!NOT_A_SAVE.some((isNotSave) => isNotSave(path))) {
        avisar("Guardado", "ok");
      }
    }
    return res;
  };
}

// Las imágenes, videos y sonidos guardados llegan como "/media/...". El panel
// instalado se abre desde un archivo local, así que hay que completarlas con
// la dirección del servidor para poder verlas o reproducirlas.
export function mediaSrc(value) {
  if (typeof value === "string" && value.startsWith("/media/")) {
    return `${BACKEND_URL}${value}`;
  }
  return value;
}
