// test/helpers/fakePage.js
//
// Una «página» de mentira para correr el código de las páginas de alertas
// sin navegador: elementos mínimos, un socket de mentira y tiempos que solo
// corren cuando la prueba lo pide. Varios scripts clásicos comparten el
// mismo ámbito global (como en un navegador).
import vm from 'node:vm';
import { EventEmitter } from 'node:events';

export function fakeElement(tag) {
  const el = {
    tagName: tag,
    children: [],
    parent: null,
    className: '',
    style: { setProperty() {} },
    classList: { add() {}, remove() {}, contains: () => false },
    currentTime: 0,
    volume: 1,
    appendChild(child) {
      child.parent = el;
      el.children.push(child);
      return child;
    },
    append(...kids) {
      kids.forEach((k) => el.appendChild(k));
    },
    remove() {
      if (!el.parent) return;
      el.parent.children = el.parent.children.filter((c) => c !== el);
      el.parent = null;
    },
    pause() {
      el.paused = true;
    },
    play() {
      el.played = (el.played || 0) + 1;
      return Promise.resolve();
    },
    requestVideoFrameCallback(fn) {
      el._frame = fn;
    },
    set textContent(v) {
      el._text = v;
    },
    get textContent() {
      return el._text || '';
    },
  };
  return el;
}

export function createFakePage({ ids = ['escena', 'dibujo', 'stage', 'conn', 'conn-text'] } = {}) {
  const socket = new EventEmitter();
  socket.sent = [];
  socket.emitToServer = socket.emit.bind(socket);
  const byId = Object.fromEntries(ids.map((id) => [id, fakeElement('div')]));
  const timers = [];
  let now = 0;
  const body = fakeElement('body');
  const audios = [];
  const context = {
    window: { location: { origin: 'http://127.0.0.1:3000' } },
    location: { search: '', origin: 'http://127.0.0.1:3000' },
    URLSearchParams,
    document: {
      body,
      documentElement: fakeElement('html'),
      getElementById: (id) => byId[id] || null,
      querySelector: (sel) => (sel.startsWith('#') ? byId[sel.slice(1)] || null : null),
      createElement: (tag) => fakeElement(tag),
    },
    fetch: () => Promise.resolve({ json: () => ({}) }),
    io: () => socket,
    Audio: function Audio(src) {
      const a = fakeElement('audio');
      a.src = src;
      audios.push(a);
      return a;
    },
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms = 0) => {
      timers.push({ fn, at: now + ms });
      return timers.length;
    },
    clearTimeout() {},
    Date: { now: () => now },
    Math,
    console,
  };
  context.window = Object.assign(context.window, context);
  vm.createContext(context);

  return {
    socket,
    byId,
    audios,
    context,
    // Corre un script clásico (comparte globales con los anteriores).
    run(code, filename = 'pagina.js') {
      vm.runInContext(code, context, { filename });
    },
    // Avanza el reloj y corre los tiempos que vencen.
    advance(ms) {
      const end = now + ms;
      for (let guard = 0; guard < 10_000; guard++) {
        timers.sort((a, b) => a.at - b.at);
        const t = timers[0];
        if (!t || t.at > end) break;
        timers.shift();
        now = t.at;
        t.fn();
      }
      now = end;
    },
    get now() {
      return now;
    },
  };
}
