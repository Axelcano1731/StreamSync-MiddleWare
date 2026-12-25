// services/backend.js
//
// Dirección del servidor de StreamSync para todos los paneles. El puerto llega
// en la dirección del panel (?backendPort=...); si no viene, es el 3000.
// Se usa 127.0.0.1 (y no "localhost") porque TikTok LIVE Studio conecta de
// forma fiable por 127.0.0.1.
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

// Todas las peticiones del panel al servidor llevan la clave (así no hay que
// tocarlas una por una).
export function installBackendKey() {
  if (!BACKEND_KEY || window.__streamsyncKey) return;
  window.__streamsyncKey = true;
  const original = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const url = typeof input === "string" ? input : input?.url;
    if (!isBackendUrl(url)) return original(input, init);
    const headers = new Headers(init.headers || (typeof input === "object" ? input.headers : undefined));
    headers.set("X-StreamSync-Key", BACKEND_KEY);
    return original(input, { ...init, headers });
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
