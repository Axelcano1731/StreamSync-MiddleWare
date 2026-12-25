// Tarea 2.7: la voz.
// - Revisa también los nombres de usuario contra las palabras bloqueadas.
// - Trae una lista inicial en español (sin bloquear palabras normales como
//   «computadora» o «vehículo»).
// - Recorta los mensajes largos sin cortar palabras.
// - No lee enlaces.
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { useTempDataDir, createFakeIo } from './helpers/setup.js';

let io;
let engine;
let config;

before(async () => {
  useTempDataDir({
    'alertConfig.json': {
      tts: { enabled: true, readUsername: false, filterSpam: false, maxLength: 200 },
      alerts: { chat: { enabled: true, tts: true }, gift: { enabled: true, tts: true }, follow: { enabled: true, tts: true } },
    },
  });
  engine = await import('../services/eventEngine.js');
  config = await import('../config/alertConfig.js');
  io = createFakeIo();
  engine.initEngine(io);
});

beforeEach(() => {
  config.updateConfig('tts', { readUsername: false, blockedWords: [], maxLength: 200, useSpanishList: true });
  io.clear();
});

let n = 0;
const chat = (comment, uniqueId = `fan_${n++}`) => engine.processEvent('chat', { uniqueId, comment });
const spoken = () => io.sent('tts').map((t) => t.text);

test('no lee enlaces: los quita y lee el resto', () => {
  chat('mira esto https://bit.ly/abc123 qué bueno');
  chat('entren a www.paginafalsa.com ya');
  chat('sígueme en tiktok.com/@alguien porfa');
  chat('https://example.com/solo-un-enlace');
  assert.deepEqual(spoken(), ['mira esto qué bueno', 'entren a ya', 'sígueme en porfa']);
});

test('la lista en español no deja leer insultos, aunque los disfracen', () => {
  for (const c of ['eres un pendejo', 'P3ND3JO', 'hijueputaaaa', 'qué MIERDA', 'malparido jaja', 'puta']) chat(c);
  assert.deepEqual(spoken(), []);
});

test('la lista en español no bloquea palabras normales', () => {
  const ok = ['se me dañó la computadora', 'mi vehículo nuevo', 'qué ridículo jaja', 'una disputa', 'el artículo', 'Penélope saluda'];
  for (const c of ok) chat(c);
  assert.deepEqual(spoken(), ok);
});

test('un nombre de usuario con palabra bloqueada no se lee', () => {
  config.updateConfig('tts', { readUsername: true });
  chat('hola a todos', 'el_pendejo_99');
  chat('hola a todos', 'putamadre123');
  chat('hola a todos', 'axel_fan');
  engine.processEvent('gift', { uniqueId: 'malparido_x', giftName: 'Rose', repeatCount: 5, diamondCount: 1 });
  engine.processEvent('follow', { uniqueId: 'gonorrea_33' });
  assert.deepEqual(spoken(), ['hola a todos', 'hola a todos', 'axel_fan dice: hola a todos', '5 Rose, 5 monedas']);
});

test('los mensajes largos se recortan sin cortar palabras ni decir «puntos»', () => {
  config.updateConfig('tts', { maxLength: 60 });
  chat('esto es un mensaje muy largo que alguien escribió para que la voz se quede hablando un buen rato');
  const [text] = spoken();
  assert.ok(text.length <= 60, text);
  assert.equal(text, 'esto es un mensaje muy largo que alguien escribió para que');
});

test('las risas y signos repetidos no se leen eternamente', () => {
  chat('jajajajajajajajajajajajajajajaja');
  chat('nooooooooooooo!!!!!!!!!');
  assert.deepEqual(spoken(), ['jajaja', 'nooo!!!']);
});

test('se puede apagar la lista en español', () => {
  config.updateConfig('tts', { useSpanishList: false });
  chat('eres un pendejo');
  assert.deepEqual(spoken(), ['eres un pendejo']);
});

test('tus palabras bloqueadas siguen funcionando como antes (también dentro de otra palabra)', () => {
  config.updateConfig('tts', { blockedWords: ['roblox'] });
  chat('robloxgratis.net entra');
  assert.deepEqual(spoken(), []);
});

test('la lista en español solo calla la voz: el comentario sigue llegando a todo lo demás', () => {
  chat('eres un pendejo');
  assert.equal(spoken().length, 0);
  assert.equal(io.sent('alert').length, 1, 'la alerta de comentario se procesa igual');
});
