// Tarea 2.5: orden de las alertas en «Mis alertas» (la página propia).
// - Los regalos grandes pasan primero (el más grande antes).
// - El mismo regalo de la misma persona se junta en una sola alerta («x5»).
// - Se mantiene lo que ya hacía la página: 3 o más del mismo tipo van juntas.
// - Ninguna alerta sale más de 30 segundos tarde (el tiempo en pausa no cuenta).
// - «Saltar» cierra la que se ve; «pausar» deja esperando las que llegan.
// Se prueba con la página de ejemplo (misma forma que la real), sin navegador.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { useTempDataDir } from './helpers/setup.js';
import { createFakePage } from './helpers/fakePage.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'mis-alertas');
const PUENTE = fs.readFileSync(path.join(HERE, '..', 'overlay', 'mis-alertas', 'puente.js'), 'utf8');
const TEXTOS = fs.readFileSync(path.join(FIXTURE, 'textos.js'), 'utf8');
const ALERTAS = fs.readFileSync(path.join(FIXTURE, 'alertas.js'), 'utf8');

const ROSA = { giftId: 5655, giftName: 'Rose', diamondCount: 1 };
const GALAXIA = { giftId: 11046, giftName: 'Galaxy', diamondCount: 1000 };
const LEON = { giftId: 6369, giftName: 'Lion', diamondCount: 29999 };
const DONA = { giftId: 5879, giftName: 'Doughnut', diamondCount: 30 };

// Abre la página de ejemplo con el script de StreamSync y anota cada alerta
// que se ve: quién, qué frase y en qué momento.
function abrir(ajustes = {}) {
  const page = createFakePage();
  page.run(TEXTOS, 'textos.js');
  page.run(`const STREAMSYNC_AJUSTES = ${JSON.stringify({ encendido: true, apagadas: {}, ...ajustes })};`, 'ajustes.js');
  page.run(ALERTAS, 'alertas.js');
  page.run(PUENTE, 'puente.js');
  const vistas = [];
  const escena = page.byId.escena;
  const pegar = escena.appendChild;
  escena.appendChild = (caja) => {
    const [nombre, frase] = caja.children.map((c) => c.textContent);
    vistas.push({ nombre, frase, en: page.now });
    return pegar(caja);
  };
  const regalo = (uniqueId, g, repeatCount = 1) => page.socket.emit('gift', { uniqueId, repeatCount, ...g });
  const sigue = (nombre) => page.socket.emit('follow', { uniqueId: nombre });
  const control = (c) => page.socket.emit('alertControl', c);
  const nombres = () => vistas.map((v) => v.nombre);
  const enPantalla = () => escena.children.length;
  return { page, vistas, regalo, sigue, control, nombres, enPantalla };
}

before(() => {
  useTempDataDir();
});

test('los regalos grandes pasan primero, el más grande antes', () => {
  const p = abrir();
  p.sigue('ana'); // se está viendo
  p.page.advance(1000);
  p.regalo('beto', ROSA);
  p.regalo('carla', GALAXIA);
  p.sigue('eli');
  p.regalo('dani', LEON);
  p.page.advance(60_000);
  assert.deepEqual(p.nombres(), ['ana', 'dani', 'carla', 'beto', 'eli']);
});

test('el mismo regalo de la misma persona se junta («x5»)', () => {
  const p = abrir();
  p.sigue('ana');
  p.page.advance(1000);
  for (let i = 0; i < 5; i++) p.regalo('beto', DONA);
  p.regalo('beto', ROSA, 10); // combo de 10
  p.regalo('beto', ROSA, 5); // otro combo de 5
  p.page.advance(60_000);
  assert.deepEqual(
    p.vistas.map((v) => `${v.nombre} ${v.frase}`),
    ['ana se unió a la prueba', 'beto mandó Doughnut x5', 'beto trajo 15 rosas'],
  );
});

test('juntar suma las monedas: cinco regalos medianos ya cuentan como grande', () => {
  const p = abrir();
  p.sigue('ana');
  p.page.advance(1000);
  p.sigue('eli');
  for (let i = 0; i < 4; i++) p.regalo('beto', DONA); // 4 × 30 = 120 monedas
  p.page.advance(60_000);
  assert.deepEqual(p.nombres(), ['ana', 'beto', 'eli']);
});

test('como antes: 3 o más del mismo tipo salen juntas en una sola', () => {
  const p = abrir();
  p.regalo('ana', DONA);
  p.page.advance(1000);
  p.sigue('beto');
  p.sigue('carla');
  p.sigue('dani');
  p.page.advance(60_000);
  assert.deepEqual(
    p.vistas.map((v) => `${v.nombre} ${v.frase}`),
    ['ana mandó Doughnut', 'beto y 2 más se unieron a la prueba'],
  );
});

test('ninguna alerta sale más de 30 segundos tarde', () => {
  const p = abrir();
  p.sigue('ana');
  const llegada = {};
  for (let i = 1; i <= 12; i++) {
    llegada[`persona${i}`] = p.page.now;
    p.regalo(`persona${i}`, { ...DONA, giftId: 9000 + i, giftName: `Regalo${i}` });
  }
  for (let t = 0; t < 120_000; t += 100) p.page.advance(100);
  const tarde = p.vistas.filter((v) => llegada[v.nombre] != null).map((v) => v.en - llegada[v.nombre]);
  assert.ok(tarde.length >= 3, `salieron ${tarde.length}`);
  assert.ok(Math.max(...tarde) <= 30_000, `la más tarde salió a los ${Math.max(...tarde)} ms`);
  assert.ok(tarde.length < 12, 'las que ya llegaban tarde no salen');
});

test('saltar cierra la alerta que se ve y sigue la próxima', () => {
  const p = abrir();
  p.sigue('ana');
  p.regalo('beto', DONA);
  p.page.advance(1000);
  assert.deepEqual(p.nombres(), ['ana']);
  p.control({ accion: 'saltar', pausadas: false });
  assert.equal(p.enPantalla(), 0, 'la de ana ya no se ve');
  p.page.advance(1200);
  assert.deepEqual(p.nombres(), ['ana', 'beto'], 'beto sale enseguida, sin esperar los 6,5 s de ana');
  // Saltar sin nada en pantalla no rompe nada.
  p.page.advance(10_000);
  p.control({ accion: 'saltar', pausadas: false });
  p.page.advance(10_000);
  assert.deepEqual(p.nombres(), ['ana', 'beto']);
});

test('saltar justo cuando empieza no deja el texto pegado en pantalla', () => {
  const p = abrir();
  p.sigue('ana');
  p.regalo('beto', DONA);
  p.page.advance(100); // ana recién empieza: su texto aún no sale
  p.control({ accion: 'saltar', pausadas: false });
  p.page.advance(1500);
  p.control({ accion: 'saltar', pausadas: false }); // beto, también al empezar
  p.page.advance(30_000);
  assert.equal(p.enPantalla(), 0, 'no queda ningún texto en pantalla');
  assert.ok(p.nombres().length <= 2);
});

test('pausar: las que llegan esperan; al seguir salen (la pausa no cuenta como tardanza)', () => {
  const p = abrir();
  p.sigue('ana');
  p.page.advance(1000);
  p.control({ accion: 'pausar', pausadas: true });
  p.regalo('beto', DONA);
  p.page.advance(120_000);
  assert.deepEqual(p.nombres(), ['ana'], 'la de ana termina; la de beto espera');
  assert.equal(p.enPantalla(), 0);
  p.control({ accion: 'seguir', pausadas: false });
  p.page.advance(1000);
  assert.deepEqual(p.nombres(), ['ana', 'beto'], 'beto sale aunque pasaron 2 minutos en pausa');
});

test('al abrir la página toma el estado de pausa que manda StreamSync', () => {
  const p = abrir();
  p.control({ accion: 'estado', pausadas: true });
  p.sigue('ana');
  p.page.advance(10_000);
  assert.deepEqual(p.nombres(), []);
  p.control({ accion: 'estado', pausadas: false });
  p.page.advance(1000);
  assert.deepEqual(p.nombres(), ['ana']);
});

test('desde cuántas monedas es «grande» se elige en el panel', () => {
  const p = abrir({ regaloGrande: 50 });
  p.sigue('ana');
  p.page.advance(1000);
  p.sigue('eli');
  p.regalo('beto', DONA, 2); // 60 monedas: grande con 50
  p.page.advance(60_000);
  assert.deepEqual(p.nombres(), ['ana', 'beto', 'eli']);

  p.page.socket.emit('misAlertasConfig', { encendido: true, textos: {}, apagadas: {}, regaloGrande: 1000 });
  p.sigue('fer');
  p.page.advance(1000);
  p.sigue('gabi');
  p.regalo('hugo', DONA, 2); // 60 monedas: ya no es grande
  p.page.advance(60_000);
  assert.deepEqual(p.nombres().slice(3), ['fer', 'gabi', 'hugo']);
});

test('el panel guarda «regalo grande» entre 1 y 1.000.000 monedas (100 si no se eligió)', async () => {
  const my = await import('../services/myAlerts.js');
  my._resetForTests();
  assert.equal(my.getMyAlertsConfig().regaloGrande, 100);
  assert.equal(my.updateMyAlertsConfig({ regaloGrande: 250 }).regaloGrande, 250);
  assert.equal(my.updateMyAlertsConfig({ regaloGrande: -3 }).regaloGrande, 1);
  assert.equal(my.updateMyAlertsConfig({ regaloGrande: 5e9 }).regaloGrande, 1_000_000);
  assert.equal(my.updateMyAlertsConfig({ regaloGrande: 'mucho' }).regaloGrande, 1_000_000);
  assert.match(my.textosScript(), /"regaloGrande":1000000/);
});

test('una página con otra forma (sin cola) sigue funcionando como siempre', () => {
  const page = createFakePage();
  page.run(TEXTOS, 'textos.js');
  page.run(
    [
      'globalThis.vistas = [];',
      "function entra(tipo, d) { globalThis.vistas.push(tipo + ':' + d.uniqueId); }",
      "const socket = io('http://localhost:3000');",
      "socket.on('follow', (d) => entra('seguidor', d));",
    ].join('\n'),
    'otra.js',
  );
  page.run(PUENTE, 'puente.js');
  page.socket.emit('follow', { uniqueId: 'ana' });
  page.socket.emit('alertControl', { accion: 'saltar', pausadas: true });
  page.socket.emit('follow', { uniqueId: 'beto' });
  assert.deepEqual([...page.context.vistas], ['seguidor:ana', 'seguidor:beto']);
});
