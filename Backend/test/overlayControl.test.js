// Tarea 2.6 (páginas de alertas de StreamSync): los botones «saltar alerta»
// y «pausar alertas» funcionan en /overlay/alerts-overlay.html y
// /overlay/entrance-overlay.html. Se corre el código de la página en una
// página de mentira (sin navegador).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

const overlayDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'overlay');

function fakeElement(tag) {
  const el = {
    tagName: tag,
    children: [],
    parent: null,
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false },
    appendChild(child) {
      child.parent = el;
      el.children.push(child);
      return child;
    },
    remove() {
      if (!el.parent) return;
      el.parent.children = el.parent.children.filter((c) => c !== el);
      el.parent = null;
    },
    pause() {
      el.paused = true;
    },
    play: () => Promise.resolve(),
    set textContent(v) {
      el._text = v;
    },
    get textContent() {
      return el._text || '';
    },
    get innerHTML() {
      return el._text || '';
    },
  };
  return el;
}

// Corre el script de la página con un «socket» de mentira.
function loadOverlay(file) {
  const html = fs.readFileSync(path.join(overlayDir, file), 'utf8');
  const script = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n');
  const socket = new EventEmitter();
  const stage = fakeElement('div');
  const byId = { stage, conn: fakeElement('div'), 'conn-text': fakeElement('span') };
  const timers = [];
  const context = {
    window: { location: { origin: 'http://127.0.0.1:3000' } },
    location: { search: '' },
    URLSearchParams,
    document: {
      documentElement: fakeElement('html'),
      getElementById: (id) => byId[id] || fakeElement('div'),
      createElement: (tag) => fakeElement(tag),
    },
    fetch: () => Promise.resolve({ json: () => ({}) }),
    io: () => socket,
    Audio: function Audio() {
      return fakeElement('audio');
    },
    // Los tiempos de la página no corren solos: la prueba decide cuándo.
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout() {},
    console,
  };
  vm.runInNewContext(script, context);
  // Corre los tiempos pendientes de hasta maxMs (por ejemplo, solo la
  // animación de salida y no lo que dura la alerta siguiente).
  const runTimers = (maxMs = Infinity) => {
    for (let guard = 0; guard < 100; guard++) {
      const i = timers.findIndex((t) => t.ms <= maxMs);
      if (i < 0) return;
      timers.splice(i, 1)[0].fn();
    }
  };
  const text = (el) => [el.textContent, ...el.children.map(text)].filter(Boolean).join(' ');
  const shown = () => stage.children.map(text);
  return { socket, stage, runTimers, shown };
}

for (const [file, event, sample] of [
  ['alerts-overlay.html', 'alertMedia', (n) => ({ type: 'follow', title: `alerta ${n}`, message: '', duration: 5000 })],
  ['entrance-overlay.html', 'entranceMedia', (n) => ({ key: 'x', title: `alerta ${n}`, message: '', duration: 5000 })],
]) {
  test(`${file}: «saltar» quita la que se ve y sigue con la próxima`, () => {
    const page = loadOverlay(file);
    page.socket.emit(event, sample(1));
    page.socket.emit(event, sample(2));
    assert.deepEqual(page.shown(), ['alerta 1']);
    page.socket.emit('alertControl', { accion: 'saltar', pausadas: false });
    page.runTimers(1000); // termina la animación de salida
    assert.deepEqual(page.shown().filter((t) => t.includes('alerta 2')).length, 1, 'sale la segunda');
    assert.ok(!page.shown().includes('alerta 1'), 'la primera ya no está');
  });

  test(`${file}: «pausar» deja esperando las que llegan; «seguir» las muestra`, () => {
    const page = loadOverlay(file);
    page.socket.emit('alertControl', { accion: 'pausar', pausadas: true });
    page.socket.emit(event, sample(1));
    page.socket.emit(event, sample(2));
    assert.deepEqual(page.shown(), [], 'en pausa no sale nada');
    page.socket.emit('alertControl', { accion: 'seguir', pausadas: false });
    assert.deepEqual(page.shown(), ['alerta 1'], 'al seguir sale la primera');
  });

  test(`${file}: si se pausa a la mitad, la que se ve termina y las demás esperan`, () => {
    const page = loadOverlay(file);
    page.socket.emit(event, sample(1));
    page.socket.emit(event, sample(2));
    page.socket.emit('alertControl', { accion: 'pausar', pausadas: true });
    page.runTimers(); // la primera termina sola
    assert.deepEqual(page.shown(), [], 'la segunda espera');
    page.socket.emit('alertControl', { accion: 'estado', pausadas: false });
    assert.deepEqual(page.shown(), ['alerta 2']);
  });
}
