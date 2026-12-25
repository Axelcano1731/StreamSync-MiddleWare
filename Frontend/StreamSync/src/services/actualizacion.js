// services/actualizacion.js
//
// Qué decir en Ajustes → «Actualizaciones» según lo que cuenta la app de
// escritorio. StreamSync se actualiza sola desde GitHub, pero nunca en pleno
// LIVE: se instala al cerrarla sin estar en vivo.
//
// Devuelve una fila como las de «Preparar directo»:
// { estado: "ok" | "espera" | "mal", titulo, detalle }.

export function filaActualizacion(e) {
  if (!e) return { estado: "espera", titulo: "Revisando…", detalle: null };
  switch (e.estado) {
    case "solo-instalada":
      return {
        estado: "espera",
        titulo: "Solo en la app instalada",
        detalle: "En modo de prueba no se buscan actualizaciones.",
      };
    case "buscando":
      return { estado: "espera", titulo: "Buscando actualizaciones…", detalle: null };
    case "al-dia":
      return { estado: "ok", titulo: "Tienes la versión más reciente", detalle: null };
    case "descargando":
      return {
        estado: "espera",
        titulo: `Descargando la versión ${e.nueva || "nueva"}`,
        detalle: Number.isFinite(e.porcentaje) ? `${e.porcentaje} %` : null,
      };
    case "lista":
      return {
        estado: "ok",
        titulo: `La versión ${e.nueva || "nueva"} está lista`,
        detalle: "Se instalará cuando cierres StreamSync sin estar en vivo. Nunca en pleno LIVE.",
      };
    case "error":
      return {
        estado: "mal",
        titulo: "No se pudo buscar actualizaciones",
        detalle: e.detalle || "GitHub no respondió. Se vuelve a intentar en 30 minutos.",
      };
    default:
      return {
        estado: "espera",
        titulo: "Todavía no se ha revisado",
        detalle: "Se revisa al abrir StreamSync y cada 30 minutos.",
      };
  }
}
