// scripts/prueba-final.mjs
//
// Prueba final de la fase 1: un LIVE simulado de verdad (en tiempo real) con
// el servidor completo, una COPIA de tus datos y una conexión de TikTok de
// mentira. Por defecto: 60 minutos, 20 eventos por segundo y dos caídas de
// internet (a los 20 y a los 40 minutos).
//
// Al final comprueba:
//   - Ningún regalo se pierde ni se cuenta doble: estadísticas, página de
//     alertas (evento «gift» de Socket.IO) y CSV cuadran con lo que llegó.
//   - TikTok a veces repite mensajes (sobre todo al reconectar): no cuentan.
//   - La memoria no crece sin límite (se mide cada minuto).
//   - minutos.csv y eventos.csv cuadran minuto a minuto con lo enviado.
//
// Uso (desde Backend/):
//   node --expose-gc --import ./test/helpers/quiet.js scripts/prueba-final.mjs
//   opciones: --min 60 --eps 20 --cortes 20,75 --datos <carpeta> --salida <archivo.json>
//
// No sale a internet, no usa tu sesión de TikTok y no toca tu carpeta de
// datos original (trabaja sobre una copia que borra al terminar).
import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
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
const minutes = Number(args.min || 60);
const eps = Number(args.eps || 20);
const outages = String(args.cortes || '20,75').split(',').map((s) => Number(s) * 1000);
const sourceDir = path.resolve(args.datos || path.join(backendDir, 'data'));
const durationMs = minutes * 60_000;
const out = (...a) => process.stderr.write(a.join(' ') + '\n'); // quiet.js calla console.log

// ---------- 1) Copia de los datos (igual que scripts/medir-eventos.mjs) ----------
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-prueba-final-'));
for (const name of ['alertConfig.json', 'alertMedia.json', 'entrances.json', 'stickerSounds.json', 'gameActions.json']) {
  const src = path.join(sourceDir, name);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(workDir, name));
}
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
const { connectSocket } = await imp('test/helpers/miniSocket.js');
const tiktokService = await imp('services/tiktokService.js');
const controller = await imp('controllers/tiktokController.js');
const stats = await imp('services/statsTracker.js');
const recorder = await imp('services/liveRecorder.js');
const server = await imp('Server.js');

const live = createFakeLive({ roomId: '7459999999999999999' });
tiktokService.setConnectionFactory(live.factory);

const started = await server.startBackendServer({
  port: 0,
  dataDir: workDir,
  autoConnect: false,
  controlKey: crypto.randomBytes(16).toString('hex'),
  testRoutes: false,
});
const port = started.server.address().port;
const base = `http://127.0.0.1:${port}`;

// La página de alertas de Streamlabs (archivo local: origen http://absolute).
const alertPage = await connectSocket(base, { origin: 'http://absolute', keep: false });
const alertGifts = { n: 0, coins: 0, units: 0 };
alertPage.on('gift', (g) => {
  alertGifts.n++;
  alertGifts.units += g.repeatCount || 1;
  alertGifts.coins += (g.diamondCount || 0) * (g.repeatCount || 1);
});

await controller.connectToTikTok('prueba_final', started.io);
const waitFor = async (check, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return check();
};
if (!(await waitFor(() => controller.getConnectionStatus().status === 'online', 5000))) {
  throw new Error('no se conectó al LIVE simulado');
}

// ---------- 2) Lo que se manda y lo que debería contarse ----------
const minuteStart = (ms) => Math.floor(ms / 60_000) * 60_000;
const expected = new Map(); // minuto -> conteos de lo que llegó
const bucketFor = (ms) => {
  const key = minuteStart(ms);
  if (!expected.has(key)) {
    expected.set(key, { viewers: null, entradas: 0, likes: 0, comentarios: 0, seguidores: 0, compartidos: 0, regalos: 0, monedas: 0 });
  }
  return expected.get(key);
};
const totals = { sent: 0, delivered: 0, lostInOutage: 0, replayed: 0, giftsProcessed: 0, giftUnits: 0, giftCoins: 0, comboFrames: 0, giftRows: 0 };
const followers = new Set();
const recent = []; // últimos mensajes entregados (para repetirlos como hace TikTok)
const RECENT_MAX = 300;

const users = Array.from({ length: 2000 }, (_, i) => `espectador_${i}`);
const pick = (n) => users[Math.floor(Math.random() * n)];
const texts = ['hola!!', 'jajaja', 'qué tal; todo bien', 'dice "hola" ñandú', '=1+1', '+57 300', '@axel saludos', 'ánimo 🔥'];

// Entrega un evento a la conexión simulada. Si está caída, TikTok no lo
// habría entregado: se cuenta aparte y no se espera en los números.
function deliver(kind, fn, count) {
  totals.sent++;
  const ms = Date.now();
  let data;
  try {
    data = fn();
  } catch {
    totals.lostInOutage++;
    return false;
  }
  totals.delivered++;
  if (count) count(bucketFor(ms), data);
  recent.push({ kind, data });
  if (recent.length > RECENT_MAX) recent.shift();
  return true;
}

let viewers = 150;
let combo = null; // combo de regalos en curso: { user, gift, groupId, frame, total }
let comboSeq = 0;
let n = 0;

function sendOne() {
  const r = n % 20;
  n++;
  const who = pick(2000);
  if (r < 10) {
    const likeCount = 1 + Math.floor(Math.random() * 15);
    deliver('like', () => live.like(who, likeCount), (b) => { b.likes += likeCount; });
  } else if (r < 14) {
    const text = texts[n % texts.length];
    deliver('chat', () => live.chat(who, text), (b) => { b.comentarios++; });
  } else if (r === 14) {
    deliver('sticker', () => live.sticker(who, 7000000 + (n % 15)), (b) => { b.comentarios++; });
  } else if (r < 17) {
    deliver('member', () => live.member(who), (b) => { b.entradas++; });
  } else if (r === 17) {
    const fan = pick(600); // muchos repiten: solo cuenta la primera vez
    deliver('follow', () => live.follow(fan), (b) => {
      if (!followers.has(fan)) {
        followers.add(fan);
        b.seguidores++;
      }
    });
  } else if (r === 18) {
    deliver('share', () => live.share(who), (b) => { b.compartidos++; });
  } else {
    sendGift(who);
  }
}

// Regalos: simples (Rose, Galaxy) y combos de Rose que duran varios eventos
// (TikTok manda un mensaje por repetición; solo el último trae repeatEnd=1
// con el total). Un combo puede quedar partido por una caída.
function sendGift(who) {
  if (combo) {
    combo.frame++;
    const last = combo.frame >= combo.total;
    const c = combo;
    const ok = deliver('gift', () => live.gift(c.user, c.gift, { repeatCount: c.frame, combo: true, groupId: c.groupId, repeatEnd: last ? 1 : 0 }), (b) => {
      if (!last) {
        totals.comboFrames++;
        return;
      }
      b.regalos += c.frame;
      b.monedas += c.frame * c.gift.diamonds;
      totals.giftsProcessed++;
      totals.giftUnits += c.frame;
      totals.giftCoins += c.frame * c.gift.diamonds;
    });
    if (last || !ok) {
      // Si el último mensaje del combo no llegó (caída), TikTok no lo repite:
      // ese combo no puede contarse. Se empieza otro.
      combo = null;
    }
    return;
  }
  const kind = n % 7;
  if (kind === 0) {
    combo = { user: who, gift: ROSE, groupId: String(900000 + comboSeq++), frame: 0, total: 3 + (comboSeq % 8) };
    return sendGift(who);
  }
  const gift = kind === 3 ? GALAXY : ROSE;
  deliver('gift', () => live.gift(who, gift), (b) => {
    b.regalos += 1;
    b.monedas += gift.diamonds;
    totals.giftsProcessed++;
    totals.giftUnits += 1;
    totals.giftCoins += gift.diamonds;
  });
}

// TikTok a veces vuelve a mandar mensajes que ya llegaron (sobre todo al
// reconectar). Se repiten tal cual (mismo msgId): no deben contar.
function replay(count) {
  const conn = live.current();
  if (!conn || !conn.connected) return 0;
  const items = recent.slice(-count);
  const { WebcastEvent } = tiktokEvents;
  const eventName = { like: WebcastEvent.LIKE, chat: WebcastEvent.CHAT, sticker: WebcastEvent.CHAT, member: WebcastEvent.MEMBER, follow: WebcastEvent.FOLLOW, share: WebcastEvent.SHARE, gift: WebcastEvent.GIFT };
  let count2 = 0;
  for (const { kind, data } of items) {
    if (!eventName[kind]) continue;
    conn.emit(eventName[kind], data);
    count2++;
  }
  totals.replayed += count2;
  return count2;
}
const tiktokEvents = await import('tiktok-live-connector');

// ---------- 3) Medidas durante la prueba ----------
const lag = monitorEventLoopDelay({ resolution: 10 });
lag.enable();
const httpMs = [];
let httpErrors = 0;
const memory = []; // por minuto
const sampleMemory = (minute) => {
  globalThis.gc?.();
  const m = process.memoryUsage();
  memory.push({ minuto: minute, heapMB: +(m.heapUsed / 1048576).toFixed(1), rssMB: +(m.rss / 1048576).toFixed(1) });
};
sampleMemory(0);

const events = [];
const drops = [
  { at: durationMs / 3, ms: outages[0] ?? 20_000 },
  { at: (durationMs * 2) / 3, ms: outages[1] ?? 75_000 },
];

const t0 = Date.now();
let stop = false;

const pinger = (async () => {
  while (!stop) {
    const t = performance.now();
    try {
      const res = await fetch(`${base}/overlay/index.html`);
      await res.arrayBuffer();
      httpMs.push(performance.now() - t);
    } catch {
      httpErrors++;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
})();

// Caídas: se corta y TikTok no responde durante un rato; después vuelve.
for (const d of drops) {
  setTimeout(() => {
    const at = ((Date.now() - t0) / 60_000).toFixed(1);
    events.push(`min ${at}: caída de ${d.ms / 1000} s`);
    out(`   ⚡ min ${at}: se cae la conexión (${d.ms / 1000} s sin TikTok)`);
    live.connectError = new Error('Websocket connection failed, Error: 503');
    live.drop();
    setTimeout(async () => {
      live.connectError = null;
      const back = Date.now();
      await waitFor(() => controller.getConnectionStatus().status === 'online', 120_000);
      const secs = ((Date.now() - back) / 1000).toFixed(1);
      const replayed = replay(RECENT_MAX);
      events.push(`min ${((Date.now() - t0) / 60_000).toFixed(1)}: reconectada ${secs} s después de volver TikTok; ${replayed} mensajes repetidos por TikTok`);
      out(`   🔌 reconectada (${secs} s después de volver TikTok); TikTok repite ${replayed} mensajes`);
    }, d.ms);
  }, d.at);
}

// Cada 30 s TikTok repite algún mensaje suelto.
const replayTimer = setInterval(() => replay(3), 30_000);

// Viewers cada 5 s.
const viewerTimer = setInterval(() => {
  viewers = Math.max(10, viewers + Math.round((Math.random() - 0.45) * 20));
  const v = viewers;
  deliver('viewers', () => live.viewers(v), (b) => { b.viewers = v; });
}, 5000);

// Memoria y avance cada minuto.
let minuteCount = 0;
const minuteTimer = setInterval(() => {
  minuteCount++;
  sampleMemory(minuteCount);
  const last = memory.at(-1);
  out(`   min ${minuteCount}/${minutes}: ${totals.delivered} eventos entregados, ${totals.giftsProcessed} regalos, memoria ${last.heapMB} MB (heap) / ${last.rssMB} MB (proceso)`);
}, 60_000);

// Carga: eps eventos por segundo, repartidos en el tiempo.
out(`▶ LIVE simulado: ${minutes} min a ${eps} eventos/s, caídas en el min ${(drops[0].at / 60000).toFixed(0)} y ${(drops[1].at / 60000).toFixed(0)}`);
await new Promise((resolve) => {
  let due = 0;
  const tick = () => {
    const elapsed = Date.now() - t0;
    if (elapsed >= durationMs) return resolve();
    due = Math.floor((elapsed / 1000) * eps);
    while (n < due) sendOne();
    setTimeout(tick, 10);
  };
  tick();
});

stop = true;
clearInterval(replayTimer);
clearInterval(viewerTimer);
clearInterval(minuteTimer);
await pinger;
lag.disable();
sampleMemory(minutes);

// Termina el LIVE: se cierra el registro.
live.end();
await waitFor(() => controller.getConnectionStatus().status === 'waiting', 5000);
await new Promise((r) => setTimeout(r, 500));
const summary = stats.getSessionSummary();

// ---------- 4) Leer los CSV ----------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ';') { row.push(cell); cell = ''; }
    else if (ch === '\r') { /* nada */ }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const livesDir = recorder.getLivesDir();
const folders = fs.existsSync(livesDir) ? fs.readdirSync(livesDir) : [];
const folder = path.join(livesDir, folders[0] || '');
const readCsv = (name) => {
  const raw = fs.readFileSync(path.join(folder, name), 'utf8');
  return { bom: raw.charCodeAt(0) === 0xfeff, rows: parseCsv(raw.replace(/^﻿/, '')) };
};
const minutosCsv = readCsv('minutos.csv');
const eventosCsv = readCsv('eventos.csv');

const pad = (x) => String(x).padStart(2, '0');
const minuteText = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// minutos.csv contra lo enviado, minuto a minuto.
const COLS = ['espectadores', 'entradas', 'likes', 'comentarios', 'seguidores', 'compartidos', 'regalos', 'monedas'];
const header = minutosCsv.rows[0];
const csvByMinute = new Map(minutosCsv.rows.slice(1).map((r) => [r[0], r]));
let lastViewers = 0;
const mismatches = [];
const csvTotals = Object.fromEntries(COLS.map((c) => [c, 0]));
const sentTotals = Object.fromEntries(COLS.map((c) => [c, 0]));
for (const [key, b] of [...expected.entries()].sort((a, b2) => a[0] - b2[0])) {
  if (b.viewers != null) lastViewers = b.viewers;
  const want = { espectadores: lastViewers, entradas: b.entradas, likes: b.likes, comentarios: b.comentarios, seguidores: b.seguidores, compartidos: b.compartidos, regalos: b.regalos, monedas: b.monedas };
  const row = csvByMinute.get(minuteText(key));
  if (!row) {
    mismatches.push(`${minuteText(key)}: falta el renglón`);
    continue;
  }
  COLS.forEach((c, i) => {
    sentTotals[c] += c === 'espectadores' ? 0 : want[c];
    const got = Number(row[i + 1]);
    if (got !== want[c]) mismatches.push(`${minuteText(key)} ${c}: CSV ${got}, enviado ${want[c]}`);
  });
}
for (const r of minutosCsv.rows.slice(1)) COLS.forEach((c, i) => { if (c !== 'espectadores') csvTotals[c] += Number(r[i + 1]) || 0; });

// eventos.csv: regalos y monedas.
const eventRows = eventosCsv.rows.slice(1);
const byType = {};
let csvGiftCoins = 0;
let csvGiftUnits = 0;
for (const r of eventRows) {
  byType[r[1]] = (byType[r[1]] || 0) + 1;
  if (r[1] === 'regalo') {
    csvGiftUnits += Number(r[4]) || 0;
    csvGiftCoins += Number(r[5]) || 0;
  }
}
const formulaSafe = eventRows.filter((r) => r[1] === 'comentario' && /^[=+\-@]/.test(r[3])).length === 0;

const sortedHttp = [...httpMs].sort((a, b) => a - b);
const pct = (p) => +(sortedHttp[Math.min(sortedHttp.length - 1, Math.floor(p * sortedHttp.length))] ?? 0).toFixed(1);
const heapAt = (m) => memory.find((x) => x.minuto === m)?.heapMB;
const half = memory.filter((x) => x.minuto >= minutes / 2);
const slope = (() => {
  const xs = half.map((x) => x.minuto);
  const ys = half.map((x) => x.heapMB);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const num = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0);
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1;
  return +(num / den).toFixed(3);
})();

const checks = {
  'regalos: estadísticas = lo que llegó': summary.totals.gifts === totals.giftUnits && summary.totals.diamonds === totals.giftCoins,
  'regalos: página de alertas = lo que llegó (uno por regalo, sin dobles)': alertGifts.n === totals.giftsProcessed && alertGifts.coins === totals.giftCoins,
  'regalos: eventos.csv = lo que llegó': (byType.regalo || 0) === totals.giftsProcessed && csvGiftCoins === totals.giftCoins && csvGiftUnits === totals.giftUnits,
  'minutos.csv = lo enviado, minuto a minuto': mismatches.length === 0,
  'una sola carpeta para todo el LIVE (las caídas no la parten)': folders.length === 1,
  'CSV con BOM (acentos bien en Excel)': minutosCsv.bom && eventosCsv.bom,
  'comentarios que parecen fórmulas quedan como texto': formulaSafe,
  'memoria estable (segunda mitad: menos de 0,1 MB por minuto)': slope < 0.1,
};

const result = {
  prueba: { minutos: minutes, eventosPorSegundo: eps, caidas: drops.map((d) => ({ minuto: +(d.at / 60000).toFixed(1), segundosSinTikTok: d.ms / 1000 })) },
  enviados: {
    eventos: totals.sent,
    entregados: totals.delivered,
    perdidosPorCaida: totals.lostInOutage,
    repetidosPorTikTok: totals.replayed,
    framesIntermediosDeCombo: totals.comboFrames,
  },
  regalos: {
    llegaron: { regalos: totals.giftsProcessed, unidades: totals.giftUnits, monedas: totals.giftCoins },
    estadisticas: { unidades: summary.totals.gifts, monedas: summary.totals.diamonds },
    paginaDeAlertas: { regalos: alertGifts.n, unidades: alertGifts.units, monedas: alertGifts.coins },
    eventosCsv: { regalos: byType.regalo || 0, unidades: csvGiftUnits, monedas: csvGiftCoins },
  },
  minutosCsv: {
    columnas: header,
    renglones: minutosCsv.rows.length - 1,
    totalesCsv: csvTotals,
    totalesEnviados: sentTotals,
    diferencias: mismatches.slice(0, 20),
  },
  eventosCsv: { renglones: eventRows.length, porTipo: byType },
  memoria: {
    heapMB: { inicio: heapAt(0), min10: heapAt(10), mitad: heapAt(Math.floor(minutes / 2)), final: heapAt(minutes) },
    rssMBFinal: memory.at(-1)?.rssMB,
    pendienteSegundaMitadMBporMin: slope,
    porMinuto: memory,
  },
  servidor: {
    respuestaMs: { n: httpMs.length, p95: pct(0.95), max: pct(1) },
    peticionesFallidas: httpErrors,
    congelamientoMaxMs: +(lag.max / 1e6).toFixed(0),
  },
  sucesos: events,
  comprobaciones: checks,
};

out(JSON.stringify(result, (k, v) => (k === 'porMinuto' ? `${v.length} medidas` : v), 2));
if (args.salida) fs.writeFileSync(args.salida, JSON.stringify(result, null, 2));
const ok = Object.values(checks).every(Boolean);
out(ok ? '✅ Prueba final: todo cuadra.' : '❌ Prueba final: hay diferencias (ver arriba).');

alertPage.close();
await server.stopBackendServer();
fs.rmSync(workDir, { recursive: true, force: true });
process.exit(ok ? 0 : 1);
