// Tarea 1.8 (lado del servidor):
// - Cada cambio de ajustes desde el panel responde «Guardado» o el error real.
// - Los sonidos por defecto (default_gift.mp3...) no existen: se quita la
//   referencia (nunca sonaban), sin tocar los sonidos elegidos por la persona.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { useTempDataDir, sleep } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-panel-prueba-0123456789';
let server;
let base;
let config;
let dataDir;

before(async () => {
  dataDir = useTempDataDir({
    'alertConfig.json': {
      alerts: {
        gift: { enabled: true, sound: 'default_gift.mp3' },
        follow: { enabled: true, sound: 'default_follow.mp3' },
        share: { enabled: true, sound: 'mi-sonido.mp3' },
      },
    },
  });
  server = await import('../Server.js');
  config = await import('../config/alertConfig.js');
  const started = await server.startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  base = `http://127.0.0.1:${started.port}`;
});

after(async () => {
  await server.stopBackendServer();
});

test('los sonidos por defecto que no existen se quitan; los propios se respetan', () => {
  const alerts = config.getConfig().alerts;
  assert.equal(alerts.gift.sound, null);
  assert.equal(alerts.follow.sound, null);
  assert.equal(alerts.share.sound, 'mi-sonido.mp3');
});

test('un cambio de ajustes responde «Guardado»', async () => {
  const panel = await connectSocket(base, { auth: { key: KEY } });
  try {
    panel.emit('updateAlertConfig', { section: 'tts', config: { volume: 0.7 } });
    await sleep(80);
    const avisos = panel.got('aviso');
    assert.ok(avisos.some((a) => a.level === 'ok' && a.message === 'Guardado'), JSON.stringify(avisos));
  } finally {
    panel.close();
  }
});

test('si no se puede guardar, el panel recibe el error real', async () => {
  const panel = await connectSocket(base, { auth: { key: KEY } });
  try {
    panel.emit('updateMinecraftConfig', { javaPath: 'C:\\no-existe\\programa.exe' });
    await sleep(80);
    const avisos = panel.got('aviso');
    assert.ok(avisos.some((a) => a.level === 'error' && /Java/.test(a.message)), JSON.stringify(avisos));
    assert.ok(!avisos.some((a) => a.message === 'Guardado'));
  } finally {
    panel.close();
  }
});

test('consultar (get...) no muestra «Guardado»', async () => {
  const panel = await connectSocket(base, { auth: { key: KEY } });
  try {
    await panel.emitWithAck('getAlertConfig');
    await sleep(50);
    assert.equal(panel.got('aviso').length, 0);
  } finally {
    panel.close();
  }
});

test('el panel puede preguntar dónde se guardan los LIVE (botón «Abrir carpeta de mis LIVE»)', async () => {
  const visor = await connectSocket(base, {});
  try {
    const res = await visor.emitWithAck('getLivesFolder');
    assert.equal(path.resolve(res.path), path.resolve(dataDir, 'lives'));
  } finally {
    visor.close();
  }
});
