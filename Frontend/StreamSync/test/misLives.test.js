// «Mis LIVE» (3.1): comparar dos LIVE y los números del eje de la gráfica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { comparar, marcasEje, duracionTexto, minutoTexto, corto, porEtiqueta } from "../src/services/misLives.js";

test("comparar dos LIVE: valor de cada uno, diferencia y %", () => {
  const a = { duracionMin: 120, espectadoresPico: 100, espectadoresPromedio: 50, entradas: 40, seguidores: 10, monedas: 0 };
  const b = { duracionMin: 90, espectadoresPico: 150, espectadoresPromedio: 60, entradas: 40, seguidores: 5, monedas: 300 };
  const filas = Object.fromEntries(comparar(a, b).map((f) => [f.clave, f]));
  assert.deepEqual(
    { a: filas.espectadoresPico.a, b: filas.espectadoresPico.b, d: filas.espectadoresPico.diferencia, p: filas.espectadoresPico.porcentaje },
    { a: 100, b: 150, d: 50, p: 50 },
  );
  assert.equal(filas.duracionMin.porcentaje, -25);
  assert.equal(filas.entradas.porcentaje, 0);
  assert.equal(filas.seguidores.porcentaje, -50);
  assert.equal(filas.monedas.porcentaje, null, "de 0 a algo no tiene %");
  assert.equal(filas.regalos.porcentaje, 0, "0 y 0: sin cambio");
});

test("el eje usa números redondos que cubren el máximo", () => {
  assert.deepEqual(marcasEje(120), [0, 50, 100, 150]);
  assert.deepEqual(marcasEje(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(marcasEje(0), [0, 1]);
  assert.deepEqual(marcasEje(1000), [0, 250, 500, 750, 1000]);
  const grande = marcasEje(23_456);
  assert.ok(grande.at(-1) >= 23_456 && grande.length <= 6);
});

test("textos de duración y minuto", () => {
  assert.equal(duracionTexto(45), "45 min");
  assert.equal(duracionTexto(125), "2 h 05 min");
  assert.equal(minutoTexto(7), "7 min");
  assert.equal(minutoTexto(62), "1:02 h");
  assert.equal(corto(12_500), "13K");
});

test("promedio por etiqueta (con música / sin música)", () => {
  const filas = porEtiqueta([
    { etiqueta: "con música", espectadoresPromedio: 40, seguidores: 10 },
    { etiqueta: "con música", espectadoresPromedio: 60, seguidores: 3 },
    { etiqueta: "sin música", espectadoresPromedio: 30, seguidores: 2 },
    { etiqueta: "", espectadoresPromedio: 999 },
    { etiqueta: "con música", sinDatos: true, espectadoresPromedio: 999 },
  ]);
  assert.deepEqual(
    filas.map((f) => [f.etiqueta, f.lives, f.promedio.espectadoresPromedio, f.promedio.seguidores]),
    [
      ["con música", 2, 50, 7],
      ["sin música", 1, 30, 2],
    ],
  );
});
