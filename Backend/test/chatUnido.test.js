// 4.1 Chat unido: el canal de Twitch se guarda con los demás ajustes.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { useTempDataDir } from './helpers/setup.js';
import { connectSocket } from './helpers/miniSocket.js';

const KEY = 'clave-de-prueba-chat-unido-0123456789';
let dir;
let chat;

before(async () => {
  dir = useTempDataDir();
  chat = await import('../services/chatUnido.js');
});

test('sin ajustes: sin canal de Twitch', () => {
  assert.deepEqual(chat.getChatUnido(), { twitch: { canal: '' } });
});

test('guarda el canal limpio (de un enlace o con #) y lo revisa', () => {
  assert.deepEqual(chat.updateChatUnido({ canal: ' https://www.twitch.tv/AxelGP ' }), { ok: true, twitch: { canal: 'axelgp' } });
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'chat-unido.json'), 'utf8'));
  assert.deepEqual(saved, { version: 1, twitch: { canal: 'axelgp' } });
  assert.throws(() => chat.updateChatUnido({ canal: 'con espacios' }), /nombre de tu canal/);
  assert.equal(chat.getChatUnido().twitch.canal, 'axelgp');
  assert.deepEqual(chat.updateChatUnido({ canal: '' }), { ok: true, twitch: { canal: '' } });
});

test('el panel lo pide y lo cambia; una página sin clave no', async () => {
  const { startBackendServer, stopBackendServer } = await import('../server.js');
  const server = await startBackendServer({ port: 0, autoConnect: false, controlKey: KEY, testRoutes: false });
  const panel = await connectSocket(`http://127.0.0.1:${server.port}`, { auth: { key: KEY } });
  const pagina = await connectSocket(`http://127.0.0.1:${server.port}`);
  try {
    assert.equal((await panel.emitWithAck('updateChatUnido', { canal: '#AxelGP' })).twitch.canal, 'axelgp');
    assert.equal((await panel.emitWithAck('verChatUnido')).twitch.canal, 'axelgp');
    assert.equal((await pagina.emitWithAck('updateChatUnido', { canal: 'otro' })).ok, false);
    assert.equal((await pagina.emitWithAck('verChatUnido')).ok, false);
  } finally {
    panel.close();
    pagina.close();
    await stopBackendServer();
  }
});
