// services/avisos.js
//
// Para que cualquier panel muestre un aviso en pantalla:
//   avisar("Guardado", "ok")
//   avisar("No se pudo guardar: ...", "error")
// Niveles: ok, info, warn, error (los de error no se cierran solos).
const oyentes = new Set();

export function avisar(message, level = "info", id) {
  const aviso = { id: id || `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, message, level, at: Date.now() };
  oyentes.forEach((fn) => fn(aviso));
}

export function onAviso(fn) {
  oyentes.add(fn);
  return () => oyentes.delete(fn);
}
