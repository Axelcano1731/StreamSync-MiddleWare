// services/misLives.js
//
// Cuentas de «Mis LIVE» que no dependen de la pantalla (y por eso se pueden
// probar): textos de fecha y duración, la comparación de dos LIVE y las
// marcas del eje de la gráfica.

export const METRICAS = [
  { clave: "duracionMin", nombre: "Duración", unidad: "min" },
  { clave: "espectadoresPico", nombre: "Espectadores (pico)" },
  { clave: "espectadoresPromedio", nombre: "Espectadores (promedio)" },
  { clave: "entradas", nombre: "Entradas" },
  { clave: "seguidores", nombre: "Seguidores nuevos" },
  { clave: "comentarios", nombre: "Comentarios" },
  { clave: "likes", nombre: "Me gusta" },
  { clave: "compartidos", nombre: "Compartidos" },
  { clave: "regalos", nombre: "Regalos" },
  { clave: "monedas", nombre: "Monedas" },
];

// Lo que se puede ver minuto a minuto en la gráfica.
export const SERIES = [
  { clave: "espectadores", nombre: "Espectadores" },
  { clave: "comentarios", nombre: "Comentarios" },
  { clave: "likes", nombre: "Me gusta" },
  { clave: "entradas", nombre: "Entradas" },
  { clave: "seguidores", nombre: "Seguidores" },
  { clave: "regalos", nombre: "Regalos" },
  { clave: "monedas", nombre: "Monedas" },
];

const pad = (n) => String(n).padStart(2, "0");
const DIAS = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];

export function fechaTexto(ms) {
  if (ms == null) return "—";
  const d = new Date(ms);
  return `${DIAS[d.getDay()]} ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function duracionTexto(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${pad(m % 60)} min`;
}

// Minuto del LIVE como en un reproductor: 0:05, 1:02:00...
export function minutoTexto(min) {
  const m = Math.max(0, Math.round(Number(min) || 0));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)}:${pad(m % 60)} h`;
}

export const numero = (n) => (Number(n) || 0).toLocaleString("es-MX");

// Dos LIVE lado a lado: valor de cada uno y cuánto cambió el segundo frente
// al primero (en número y en %).
export function comparar(a, b) {
  return METRICAS.map(({ clave, nombre, unidad }) => {
    const va = Number(a?.[clave]) || 0;
    const vb = Number(b?.[clave]) || 0;
    const diferencia = vb - va;
    const porcentaje = va === 0 ? (vb === 0 ? 0 : null) : Math.round((diferencia / va) * 100);
    return { clave, nombre, unidad, a: va, b: vb, diferencia, porcentaje };
  });
}

// Marcas del eje con números redondos (0, 50, 100...) que cubren el máximo.
export function marcasEje(max, cuantas = 4) {
  const tope = Math.max(1, Number(max) || 0);
  const crudo = tope / cuantas;
  const potencia = 10 ** Math.floor(Math.log10(crudo));
  const paso = [1, 2, 2.5, 5, 10].map((f) => f * potencia).find((p) => p >= crudo) || potencia * 10;
  const pasoLimpio = paso < 1 ? 1 : Math.round(paso);
  const marcas = [];
  for (let v = 0; v < tope + pasoLimpio; v += pasoLimpio) {
    marcas.push(v);
    if (v >= tope) break;
  }
  return marcas;
}

// Texto corto para el eje: 1,500 / 12K.
export function corto(n) {
  const v = Number(n) || 0;
  if (Math.abs(v) >= 10_000) return `${Math.round(v / 1000)}K`;
  return v.toLocaleString("es-MX");
}

// Promedio de cada número por etiqueta (por ejemplo «con música» frente a
// «sin música»), para la tabla de una prueba.
export function porEtiqueta(lives) {
  const grupos = new Map();
  for (const l of lives || []) {
    if (!l.etiqueta || l.sinDatos) continue;
    if (!grupos.has(l.etiqueta)) grupos.set(l.etiqueta, []);
    grupos.get(l.etiqueta).push(l);
  }
  return [...grupos.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([etiqueta, lista]) => {
      const promedio = {};
      for (const { clave } of METRICAS) {
        promedio[clave] = Math.round(lista.reduce((s, l) => s + (Number(l[clave]) || 0), 0) / lista.length);
      }
      return { etiqueta, lives: lista.length, promedio };
    });
}
