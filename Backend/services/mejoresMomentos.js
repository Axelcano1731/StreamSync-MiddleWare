// services/mejoresMomentos.js
//
// Los mejores momentos de un LIVE:
// - Minutos donde comentarios, likes o entradas suben muy por encima de lo
//   normal EN ESE MISMO LIVE (lo normal = la mediana de ese LIVE; así un LIVE
//   grande y uno pequeño se miden cada uno con su propia vara).
// - Los momentos que marcaste con el celular o el Stream Deck.
// Cada uno con el archivo y el minuto exacto de tu grabación.
import path from 'path';
import { writeFileSafe } from '../config/storage.js';
import { getLive } from './misLives.js';
import { getLivesDir, csvRow } from './liveRecorder.js';
import { getRecordingsFolder, listRecordings, locate } from './grabaciones.js';

const PICOS = [
  { clave: 'comentarios', nombre: 'Comentarios', minimo: 5 },
  { clave: 'likes', nombre: 'Likes', minimo: 100 },
  { clave: 'entradas', nombre: 'Entradas', minimo: 3 },
];
const MIN_MINUTOS = 10; // con menos no hay «lo normal» con qué comparar
const MAX_PICOS = 15;
const BOM = '﻿';

function mediana(values) {
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  if (!n) return 0;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// Un minuto es pico si su número es al menos 2,5 veces lo normal y además
// sale claramente del vaivén de ese LIVE (3 desviaciones) y pasa un mínimo
// (5 comentarios, 100 likes, 3 entradas). Minutos seguidos = un momento.
export function detectarPicos(minutos, { max = MAX_PICOS } = {}) {
  if (!Array.isArray(minutos) || minutos.length < MIN_MINUTOS) return [];
  const hits = new Map(); // minuto -> razones
  for (const p of PICOS) {
    const values = minutos.map((m) => Number(m[p.clave]) || 0);
    const normal = mediana(values);
    const vaiven = mediana(values.map((v) => Math.abs(v - normal))) * 1.4826;
    const umbral = Math.max(p.minimo, normal * 2.5, normal + 3 * vaiven);
    minutos.forEach((m, i) => {
      const valor = values[i];
      if (valor < umbral) return;
      if (!hits.has(m.minuto)) hits.set(m.minuto, []);
      hits.get(m.minuto).push({
        clave: p.clave,
        nombre: p.nombre,
        valor,
        normal: Math.round(normal * 10) / 10,
        veces: normal > 0 ? Math.round(valor / normal) : null,
        fuerza: valor / umbral,
      });
    });
  }

  const grupos = [];
  for (const minuto of [...hits.keys()].sort((a, b) => a - b)) {
    const last = grupos.at(-1);
    if (last && minuto - last.hastaMin <= 1) {
      last.hastaMin = minuto;
      last.items.push(...hits.get(minuto));
    } else {
      grupos.push({ desdeMin: minuto, hastaMin: minuto, items: [...hits.get(minuto)] });
    }
  }

  const horaDe = new Map(minutos.map((m) => [m.minuto, m.hora]));
  return grupos
    .map((g) => ({
      tipo: 'pico',
      minuto: g.desdeMin,
      desdeMin: g.desdeMin,
      hastaMin: g.hastaMin,
      hora: horaDe.get(g.desdeMin) ?? null,
      razones: PICOS.map((p) => g.items.filter((i) => i.clave === p.clave).sort((a, b) => b.valor - a.valor)[0])
        .filter(Boolean)
        .map(({ fuerza: _fuerza, ...r }) => r),
      puntaje: Math.round(Math.max(...g.items.map((i) => i.fuerza)) * 100) / 100,
    }))
    .sort((a, b) => b.puntaje - a.puntaje)
    .slice(0, max)
    .sort((a, b) => a.minuto - b.minuto);
}

export function quePaso(m) {
  if (m.tipo === 'marcado') return m.nota ? `Marcado: ${m.nota}` : 'Marcado con el botón';
  return m.razones.map((r) => (r.veces != null ? `${r.nombre} x${r.veces}` : `${r.nombre}: ${r.valor}`)).join(', ');
}

export async function getMomentos(id) {
  const live = await getLive(id);
  if (!live.ok) return live;
  const { inicio, fin } = live.resumen;
  const marcados = (live.momentos || []).map((m) => ({
    tipo: 'marcado',
    minuto: Number.isFinite(m.minuto) ? m.minuto : inicio != null ? Math.max(0, Math.floor((m.hora - inicio) / 60_000)) : null,
    hora: m.hora,
    nota: m.nota || '',
  }));
  const momentos = [...marcados, ...detectarPicos(live.minutos)].sort(
    (a, b) => (a.hora ?? 0) - (b.hora ?? 0) || (a.tipo === 'marcado' ? -1 : 1),
  );

  const carpeta = getRecordingsFolder();
  let recs = [];
  let aviso = null;
  if (!carpeta.carpeta) {
    aviso = 'No sé dónde guarda Streamlabs tus grabaciones. Elige la carpeta con «Cambiar carpeta».';
  } else {
    try {
      recs = await listRecordings(carpeta.carpeta, { desde: inicio ?? -Infinity, hasta: fin ?? Infinity });
      if (!recs.length) aviso = 'En esa carpeta no hay grabaciones de este LIVE (se reconocen por la hora en el nombre, como «2026-12-24 20-18-04.mp4»).';
    } catch (err) {
      aviso = err.code === 'ENOENT' ? `No encontré la carpeta de grabaciones: ${carpeta.carpeta}` : `No se pudo leer la carpeta de grabaciones: ${err.message}`;
    }
  }
  for (const m of momentos) {
    m.clave = `${m.tipo}-${m.hora}`; // para pedir su recorte
    m.quepaso = quePaso(m);
    m.grabacion = m.hora == null ? null : locate(m.hora, recs);
    if (!m.grabacion) m.sinGrabacion = recs.length ? 'No hay grabación de ese momento.' : aviso;
  }
  return { ok: true, id, inicio, momentos, grabaciones: { ...carpeta, encontradas: recs.length, aviso } };
}

const pad = (n) => String(n).padStart(2, '0');
const clock = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

// lives/<LIVE>/mejores-momentos.csv, para Excel.
export async function exportMomentosCsv(id) {
  const r = await getMomentos(id);
  if (!r.ok) throw new Error(r.error);
  const text =
    BOM +
    csvRow(['hora', 'minuto del LIVE', 'qué pasó', 'archivo de la grabación', 'minuto de la grabación']) +
    r.momentos
      .map((m) => csvRow([m.hora == null ? '' : clock(m.hora), m.minuto, m.quepaso, m.grabacion?.archivo ?? '', m.grabacion?.texto ?? 'sin grabación']))
      .join('');
  const archivo = path.join(getLivesDir(), id, 'mejores-momentos.csv');
  writeFileSafe(archivo, text);
  return { ok: true, archivo, momentos: r.momentos.length };
}
