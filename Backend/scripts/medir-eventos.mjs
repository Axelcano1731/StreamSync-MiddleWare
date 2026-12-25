// scripts/medir-eventos.mjs
//
// Mide cuánto tarda StreamSync en procesar cada evento y si el servidor se
// atrasa con carga, usando una COPIA de una carpeta de datos real y un LIVE
// simulado. No toca la carpeta original.
//
// Uso:
//   node scripts/medir-eventos.mjs --datos <carpeta> --eps 3 --seg 40
//
//   --datos  carpeta con alertConfig.json, alertMedia.json, entrances.json...
//            (por defecto, Backend/data)
//   --eps    eventos por segundo durante la prueba de carga
//   --seg    duración de la prueba de carga, en segundos
//   --salida archivo donde guardar el resultado en JSON (opcional)
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { performance, monitorEventLoopDelay } from 'perf_hooks';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.join(__dirname, '..');

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
    return acc;
  }, [])
);
const sourceDir = path.resolve(args.datos || path.join(backendDir, 'data'));
const eps = Number(args.eps || 3);
const seconds = Number(args.seg || 40);

// 1) Copia de los datos (sin la sesión de Spotify: la prueba no debe salir a internet).
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-medicion-'));
const COPY = ['alertConfig.json', 'alertMedia.json', 'entrances.json', 'stickerSounds.json', 'gameActions.json'];
let copiedBytes = 0;
for (const name of COPY) {
  const src = path.join(sourceDir, name);
  if (!fs.existsSync(src)) continue;
  fs.copyFileSync(src, path.join(workDir, name));
  copiedBytes += fs.statSync(src).size;
}
// Apaga lo que llama a programas de fuera (juegos y Minecraft) en la copia.
const patchJson = (name, fn) => {
  const file = path.join(workDir, name);
  if (!fs.existsSync(file)) return;
  const json = JSON.parse(fs.readFileSync(file, 'utf8'));
  fn(json);
  fs.writeFileSync(file, JSON.stringify(json, null, 2));
};
patchJson('gameActions.json', (j) => { j.enabled = false; });
patchJson('alertConfig.json', (j) => {
  if (j.minecraftActions) j.minecraftActions.enabled = false;
  if (j.webhooks) j.webhooks.items = [];
  if (j.tiktok) j.tiktok.autoConnect = false;
});
process.env.STREAMSYNC_DATA_DIR = workDir;

const imp = (rel) => import(pathToFileURL(path.join(backendDir, rel)).href);
const { createFakeLive, GALAXY, ROSE } = await imp('test/helpers/fakeTikTok.js');
const tiktokService = await imp('services/tiktokService.js');
const controller = await imp('controllers/tiktokController.js');
const server = await imp('Server.js');

const live = createFakeLive();
tiktokService.setConnectionFactory(live.factory);

// 2) Arranca el servidor real en un puerto libre.
const startedAt = performance.now();
// Sin "Conectar sola": la medición usa el LIVE simulado, nunca TikTok real.
const started = await server.startBackendServer({ port: 0, dataDir: workDir, autoConnect: false });
const port = started.server.address().port;
const startupMs = performance.now() - startedAt;

await controller.connectToTikTok('medicion', started.io);
await new Promise((r) => setTimeout(r, 200));

const stats = (arr) => {
  const s = [...arr].sort((a, b) => a - b);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  const avg = s.reduce((a, b) => a + b, 0) / (s.length || 1);
  return { n: s.length, promedio: +avg.toFixed(2), p95: +(pick(0.95) ?? 0).toFixed(2), max: +(s[s.length - 1] ?? 0).toFixed(2) };
};

// 3) Tiempo por evento (sin carga).
const perEvent = { like: [], chat: [], memberJoin: [] };
for (let i = 0; i < 20; i++) {
  let t = performance.now();
  live.like(`fan_${i}`, 10);
  perEvent.like.push(performance.now() - t);
  t = performance.now();
  live.chat(`fan_${i}`, `hola ${i}`);
  perEvent.chat.push(performance.now() - t);
  t = performance.now();
  live.member(`nuevo_${i}`);
  perEvent.memberJoin.push(performance.now() - t);
}

// 4) Carga: eps eventos por segundo durante `seconds`, mientras se mide cuánto
//    tarda el servidor en contestar una petición cada 100 ms.
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
const httpLatency = [];
let httpErrors = 0;
let stopPing = false;
const ping = async () => {
  while (!stopPing) {
    const t = performance.now();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/overlay/index.html`);
      await res.arrayBuffer();
      httpLatency.push(performance.now() - t);
    } catch {
      httpErrors++;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
};
const pingDone = ping();

let sent = 0;
const total = Math.round(eps * seconds);
const loadStart = performance.now();
await new Promise((resolve) => {
  const tick = () => {
    const due = Math.min(total, Math.floor(((performance.now() - loadStart) / 1000) * eps));
    while (sent < due) {
      const r = sent % 20;
      const who = `viewer_${sent % 300}`;
      if (r < 12) live.like(who, 5);
      else if (r < 17) live.chat(who, `mensaje ${sent}`);
      else if (r < 19) live.member(who);
      else live.gift(who, sent % 40 === 19 ? GALAXY : ROSE);
      sent++;
    }
    if (sent >= total) return resolve();
    setTimeout(tick, 5);
  };
  tick();
});
const loadMs = performance.now() - loadStart;
stopPing = true;
await pingDone;
lag.disable();

const result = {
  datos: { carpeta: sourceDir, megasCopiados: +(copiedBytes / 1048576).toFixed(1) },
  arranqueServidorMs: +startupMs.toFixed(0),
  msPorEvento: { like: stats(perEvent.like), chat: stats(perEvent.chat), memberJoin: stats(perEvent.memberJoin) },
  carga: {
    eventosPorSegundo: eps,
    segundosPedidos: seconds,
    segundosReales: +(loadMs / 1000).toFixed(1),
    eventosEnviados: sent,
    respuestaServidorMs: stats(httpLatency),
    peticionesFallidas: httpErrors,
    congelamientoMaxMs: +(lag.max / 1e6).toFixed(0),
  },
  memoriaMB: +(process.memoryUsage().rss / 1048576).toFixed(0),
};

console.log(JSON.stringify(result, null, 2));
if (args.salida) fs.writeFileSync(args.salida, JSON.stringify(result, null, 2));

await server.stopBackendServer();
fs.rmSync(workDir, { recursive: true, force: true });
process.exit(0);
