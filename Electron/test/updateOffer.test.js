// Tarea 1.10: la app no ofrece reiniciar para actualizarse durante un LIVE.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createUpdateOffer } = require('../updateOffer.js');

// Reloj de mentira: los «cada minuto» se disparan a mano.
function setup({ live = false, answer = true } = {}) {
  const state = { live, answer, asked: 0, installed: 0, blocked: 0, timers: [] };
  const offer = createUpdateOffer({
    isLive: () => state.live,
    ask: async () => {
      state.asked += 1;
      return typeof state.answer === 'function' ? state.answer() : state.answer;
    },
    install: () => {
      state.installed += 1;
    },
    onBlocked: () => {
      state.blocked += 1;
    },
    setTimer: (fn) => {
      const t = { fn };
      state.timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      state.timers = state.timers.filter((x) => x !== t);
    },
  });
  const tick = async () => {
    const due = state.timers.splice(0);
    for (const t of due) await t.fn();
  };
  return { state, offer, tick };
}

test('sin LIVE: pregunta y, si eliges reiniciar, instala', async () => {
  const { state, offer } = setup();
  await offer.downloaded({ version: '1.1.0' });
  assert.equal(state.asked, 1);
  assert.equal(state.installed, 1);
});

test('en vivo: no pregunta ni reinicia; pregunta cuando el LIVE termina', async () => {
  const { state, offer, tick } = setup({ live: true });
  await offer.downloaded({ version: '1.1.0' });
  assert.equal(state.asked, 0, 'no pregunta en vivo');
  assert.equal(state.installed, 0, 'no reinicia en vivo');

  // Una hora de LIVE: se revisa cada minuto y nunca pregunta.
  for (let i = 0; i < 60; i += 1) await tick();
  assert.equal(state.asked, 0);
  assert.equal(state.installed, 0);

  // Termina el LIVE: en la siguiente revisión pregunta.
  state.live = false;
  await tick();
  assert.equal(state.asked, 1);
  assert.equal(state.installed, 1);
});

test('si empieza un LIVE mientras lees el mensaje, no reinicia aunque elijas reiniciar', async () => {
  const { state, offer } = setup({
    answer: () => {
      state.live = true; // saliste en vivo con la ventana abierta
      return true;
    },
  });
  await offer.downloaded({ version: '1.1.0' });
  assert.equal(state.asked, 1);
  assert.equal(state.installed, 0);
  assert.equal(state.blocked, 1, 'avisa que se instalará al cerrar');
});

test('si eliges «Después», no vuelve a preguntar por la misma versión', async () => {
  const { state, offer } = setup({ answer: false });
  await offer.downloaded({ version: '1.1.0' });
  await offer.downloaded({ version: '1.1.0' }); // electron-updater lo repite cada 30 min
  assert.equal(state.asked, 1);
  assert.equal(state.installed, 0);
  await offer.downloaded({ version: '1.1.1' }); // una versión nueva sí se ofrece
  assert.equal(state.asked, 2);
});

test('si no se puede saber si estás en vivo, no reinicia', async () => {
  const state = { asked: 0, installed: 0 };
  const offer = createUpdateOffer({
    isLive: () => {
      throw new Error('el backend no responde');
    },
    ask: async () => {
      state.asked += 1;
      return true;
    },
    install: () => {
      state.installed += 1;
    },
    setTimer: () => ({}),
    clearTimer: () => {},
  });
  await offer.downloaded({ version: '1.1.0' });
  assert.equal(state.asked, 0);
  assert.equal(state.installed, 0);
});
