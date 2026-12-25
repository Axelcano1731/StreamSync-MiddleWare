// Tarea 1.1 (memoria en LIVE largos): nada debe crecer sin fin con cada
// evento. Encontrado con la prueba final de 60 minutos: el servidor guardaba
// en una lista cada alerta que salía y nunca la vaciaba (nadie la lee), así
// que la memoria subía ~0,5 MB por minuto con un LIVE movido.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, createFakeIo, flush } from './helpers/setup.js';
import { createFakeLive } from './helpers/fakeTikTok.js';

let engine;
let live;

before(async () => {
  useTempDataDir();
  const io = createFakeIo();
  engine = await import('../services/eventEngine.js');
  const tiktokService = await import('../services/tiktokService.js');
  const controller = await import('../controllers/tiktokController.js');
  engine.initEngine(io);
  live = createFakeLive();
  tiktokService.setConnectionFactory(live.factory);
  await controller.connectToTikTok('prueba', io);
  await flush();
  io.emitted.length = 0;
});

test('la lista de alertas recientes no crece con cada evento', async () => {
  for (let i = 0; i < 3000; i++) {
    const who = `espectador_${i % 500}`;
    if (i % 3 === 0) live.like(who, 5);
    else if (i % 3 === 1) live.chat(who, 'hola!!');
    else live.gift(who);
    if (i % 300 === 0) await flush();
  }
  live.follow('ultima_persona');
  await flush();
  const kept = engine.getEventQueue().length;
  assert.ok(kept > 0, 'guarda las últimas alertas');
  assert.ok(kept <= 100, `guarda ${kept} alertas (deben ser 100 como mucho)`);
  // Las que quedan son las más recientes.
  const last = engine.getEventQueue().at(-1);
  assert.equal(last.type, 'follow');
  assert.equal(last.data.uniqueId, 'ultima_persona');
});
