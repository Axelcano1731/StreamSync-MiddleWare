// La voz (lectura del chat) no debe quedarse muda si al abrir StreamSync
// todavía no hay internet (por ejemplo, recién prendida la PC).
// - Habla con la voz guardada (o Dalia) aunque la lista de voces no llegue.
// - La lista se vuelve a pedir sola hasta que llega.
// - El fallo se avisa (una vez), no solo en la consola.
import { test } from "node:test";
import assert from "node:assert/strict";
import { vozInicial, elegirVoz, cargarVoces, VOZ_POR_DEFECTO } from "../src/services/voces.js";

const LISTA = [
  { shortName: "en-US-AriaNeural", name: "Aria", locale: "en-US" },
  { shortName: "es-ES-ElviraNeural", name: "Elvira", locale: "es-ES" },
  { shortName: "es-MX-DaliaNeural", name: "Dalia", locale: "es-MX" },
  { shortName: "es-MX-JorgeNeural", name: "Jorge", locale: "es-MX" },
];

test("sin lista todavía: se puede hablar con la voz guardada o con Dalia", () => {
  assert.equal(vozInicial("es-MX-JorgeNeural").shortName, "es-MX-JorgeNeural");
  assert.equal(vozInicial("es-MX-JorgeNeural").name, "Jorge");
  assert.equal(vozInicial(null).shortName, VOZ_POR_DEFECTO);
  assert.equal(vozInicial(null).name, "Dalia");
});

test("con lista: la guardada; si ya no existe, Dalia; si no, la primera en español", () => {
  assert.equal(elegirVoz(LISTA, "es-MX-JorgeNeural").name, "Jorge");
  assert.equal(elegirVoz(LISTA, "xx-borrada").name, "Dalia");
  assert.equal(elegirVoz(LISTA.filter((v) => v.name !== "Dalia"), null).name, "Elvira");
  assert.equal(elegirVoz([], null), null);
});

test("si la lista no llega, avisa una vez y la vuelve a pedir sola hasta que llega", async () => {
  const timers = [];
  let pedidos = 0;
  const fallos = [];
  let cargada = null;
  cargarVoces({
    pedir: async () => {
      pedidos++;
      if (pedidos < 3) throw new Error("Failed to fetch");
      return LISTA;
    },
    alCargar: (lista) => (cargada = lista),
    alFallar: (err, intento) => fallos.push(intento),
    esperaMs: 15000,
    programar: (fn, ms) => timers.push({ fn, ms }),
    cancelar: () => {},
  });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pedidos, 1);
  assert.deepEqual(fallos, [1]);
  assert.equal(timers.at(-1).ms, 15000);
  timers.at(-1).fn();
  await new Promise((r) => setTimeout(r, 0));
  timers.at(-1).fn();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pedidos, 3);
  assert.deepEqual(fallos, [1, 2], "cada fallo se informa (el panel muestra solo el primero)");
  assert.equal(cargada, LISTA);
});

test("al cerrar el panel deja de pedirla", async () => {
  const timers = [];
  let cancelado = 0;
  const parar = cargarVoces({
    pedir: async () => {
      throw new Error("sin internet");
    },
    alCargar: () => assert.fail("no debía cargar"),
    alFallar: () => {},
    programar: (fn) => (timers.push(fn), 7),
    cancelar: (id) => id === 7 && cancelado++,
  });
  await new Promise((r) => setTimeout(r, 0));
  parar();
  assert.equal(cancelado, 1);
});
