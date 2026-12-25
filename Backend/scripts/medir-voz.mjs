// scripts/medir-voz.mjs
//
// Mide cuánto tarda la voz en tener listo el audio de cada frase (lo que
// tardas en oírla desde que llega el comentario). Usa la voz de Microsoft
// Edge, como la app; necesita internet. Solo manda estas frases de prueba.
//
// Uso: node scripts/medir-voz.mjs [--veces 8] [--salida archivo.json]
import fs from 'fs';
import { performance } from 'perf_hooks';
import { synthesize, closeVoiceConnections } from '../services/ttsService.js';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, [])
);
const times = Number(args.veces || 8);
const phrases = ['hola a todos', 'qué buen juego', 'saludos desde Colombia', 'vamos que se puede', 'jajaja qué risa', 'buenas noches'];

const ms = [];
for (let i = 0; i < times; i++) {
  const t = performance.now();
  const audio = await synthesize(phrases[i % phrases.length], { voice: 'es-MX-DaliaNeural' });
  ms.push(+(performance.now() - t).toFixed(0));
  if (!audio?.length) throw new Error('audio vacío');
  // Como en un LIVE: los comentarios llegan con unos segundos entre sí.
  await new Promise((r) => setTimeout(r, 1500));
}
const sorted = [...ms].sort((a, b) => a - b);
const result = {
  frases: ms.length,
  msPorFrase: ms,
  primera: ms[0],
  promedioSinLaPrimera: +(ms.slice(1).reduce((a, b) => a + b, 0) / Math.max(1, ms.length - 1)).toFixed(0),
  mediana: sorted[Math.floor(sorted.length / 2)],
};
console.log(JSON.stringify(result, null, 2));
if (args.salida) fs.writeFileSync(args.salida, JSON.stringify(result, null, 2));
closeVoiceConnections();
process.exit(0);
