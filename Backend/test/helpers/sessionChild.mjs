// test/helpers/sessionChild.mjs
//
// Una "StreamSync" en otro proceso, para probar que el progreso del LIVE
// sobrevive a cerrar la app. Uso:
//   node sessionChild.mjs <carpeta-de-datos> antes    -> conecta, 2.010 monedas, espera al guardado y se cierra de golpe
//   node sessionChild.mjs <carpeta-de-datos> despues  -> abre de nuevo, conecta al MISMO LIVE e imprime lo que recuerda
const [dataDir, phase] = process.argv.slice(2);
process.env.STREAMSYNC_DATA_DIR = dataDir;

const { createFakeLive, GALAXY, ROSE } = await import('./fakeTikTok.js');
const { createFakeIo, sleep } = await import('./setup.js');
const tiktokService = await import('../../services/tiktokService.js');
const controller = await import('../../controllers/tiktokController.js');
const liveSession = await import('../../services/liveSession.js');
const stats = await import('../../services/statsTracker.js');
const config = await import('../../config/alertConfig.js');
const engine = await import('../../services/eventEngine.js');

const io = createFakeIo();
engine.initEngine(io);
liveSession._setTimingForTests({ saveEveryMs: 50 });
const live = createFakeLive({ roomId: '7450000000000000777', isLive: true });
tiktokService.setConnectionFactory(live.factory);

const online = async () => {
  for (let i = 0; i < 200 && io.sent('status').at(-1)?.status !== 'online'; i++) await sleep(5);
};

controller.connectToTikTok('axelgp', io);
await online();

if (phase === 'antes') {
  config.updateConfig('goals', { diamonds: { enabled: true, target: 5000 } });
  live.gift('fan1', GALAXY, { msgId: '7400000000000000901' });
  live.gift('fan2', GALAXY, { msgId: '7400000000000000902' });
  live.gift('fan3', ROSE, { repeatCount: 10, msgId: '7400000000000000903' });
  await sleep(20);
  await sleep(150); // da tiempo al guardado automático (cada 50 ms en la prueba)
  // Cierre de golpe, sin apagar nada (como si se cerrara la app o se colgara).
  process.stdout.write(JSON.stringify({ diamonds: stats.getSessionSummary().totals.diamonds }) + '\n');
  process.exit(0);
}

await sleep(20);
// Al reconectar, TikTok vuelve a mandar los últimos mensajes: no deben sumar.
live.gift('fan1', GALAXY, { msgId: '7400000000000000901' });
await sleep(20);
process.stdout.write(
  JSON.stringify({
    diamonds: stats.getSessionSummary().totals.diamonds,
    goal: config.getConfig().goals.diamonds.current,
    topDonor: stats.getTopDonors(1)[0]?.uniqueId ?? null,
    resumed: io.sent('status').at(-1)?.resumed ?? false,
  }) + '\n',
);
process.exit(0);
