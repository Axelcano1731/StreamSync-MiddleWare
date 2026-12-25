// services/backend.js
//
// Dirección del servidor de StreamSync para todos los paneles. El puerto llega
// en la dirección del panel (?backendPort=...); si no viene, es el 3000.
// Se usa 127.0.0.1 (y no "localhost") porque TikTok LIVE Studio conecta de
// forma fiable por 127.0.0.1.
const params = new URLSearchParams(window.location.search);

export const BACKEND_PORT = params.get("backendPort") || "3000";
export const BACKEND_URL = `http://127.0.0.1:${BACKEND_PORT}`;

// Las imágenes, videos y sonidos guardados llegan como "/media/...". El panel
// instalado se abre desde un archivo local, así que hay que completarlas con
// la dirección del servidor para poder verlas o reproducirlas.
export function mediaSrc(value) {
  if (typeof value === "string" && value.startsWith("/media/")) {
    return `${BACKEND_URL}${value}`;
  }
  return value;
}
