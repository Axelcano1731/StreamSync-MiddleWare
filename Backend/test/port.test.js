// Tarea 1.7: mismo puerto siempre.
// Si otro programa ya usa el puerto 3000, StreamSync dice cuál es y NO se
// cambia a otro puerto en silencio (tus fuentes de Streamlabs apuntan al 3000).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import net from 'net';
import path from 'path';
import { useTempDataDir } from './helpers/setup.js';

let server;

before(async () => {
  useTempDataDir();
  server = await import('../Server.js');
});

after(async () => {
  await server.stopBackendServer();
});

function occupy(host) {
  return new Promise((resolve) => {
    const other = http.createServer((req, res) => res.end('otro programa'));
    other.listen(0, host, () => resolve(other));
  });
}

function answers(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
  });
}

const start = (port) => server.startBackendServer({ port, autoConnect: false, testRoutes: false });

test('si otro programa usa el puerto, dice cuál y no se cambia a otro', async () => {
  const other = await occupy('127.0.0.1');
  const port = other.address().port;
  try {
    await assert.rejects(start(port), (err) => {
      assert.equal(err.code, 'PUERTO_OCUPADO');
      assert.match(err.message, new RegExp(`puerto ${port}`));
      // El que ocupa el puerto es este mismo proceso: node.exe, o electron.exe
      // si las pruebas corren con el Node de Electron.
      if (process.platform === 'win32') assert.ok(err.message.toLowerCase().includes(path.basename(process.execPath).toLowerCase()), 'nombra el programa');
      return true;
    });
    assert.equal(await answers(port + 1), false, 'no abrió el puerto siguiente');
  } finally {
    other.close();
  }
});

test('también lo detecta si el otro escucha en todas las direcciones (como la versión anterior)', async () => {
  // En Windows dos programas pueden abrir el mismo puerto si uno usa "todas
  // las direcciones" y el otro 127.0.0.1: el tráfico quedaría repartido.
  const other = await occupy('::');
  const port = other.address().port;
  try {
    await assert.rejects(start(port), { code: 'PUERTO_OCUPADO' });
  } finally {
    other.close();
  }
});

test('cuando el puerto se libera, «Reintentar» funciona', async () => {
  const other = await occupy('127.0.0.1');
  const port = other.address().port;
  await assert.rejects(start(port), { code: 'PUERTO_OCUPADO' });
  await new Promise((resolve) => other.close(resolve));
  const started = await start(port);
  assert.equal(started.port, port);
  assert.equal(await answers(port), true);
});
