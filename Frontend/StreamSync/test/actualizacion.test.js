// 4.5 Ajustes → «Actualizaciones»: lo que se ve en cada caso, en español,
// y los errores en pantalla (no solo en la consola).
import { test } from "node:test";
import assert from "node:assert/strict";
import { filaActualizacion } from "../src/services/actualizacion.js";

test("al día, descargando y lista", () => {
  assert.equal(filaActualizacion({ estado: "al-dia" }).estado, "ok");
  const bajando = filaActualizacion({ estado: "descargando", nueva: "1.2.0", porcentaje: 45 });
  assert.equal(bajando.titulo, "Descargando la versión 1.2.0");
  assert.equal(bajando.detalle, "45 %");
  const lista = filaActualizacion({ estado: "lista", nueva: "1.2.0" });
  assert.equal(lista.estado, "ok");
  assert.match(lista.detalle, /sin estar en vivo/);
});

test("un error se ve en rojo con el motivo", () => {
  const fila = filaActualizacion({ estado: "error", detalle: "todavía no hay versiones publicadas en GitHub." });
  assert.equal(fila.estado, "mal");
  assert.equal(fila.titulo, "No se pudo buscar actualizaciones");
  assert.equal(fila.detalle, "todavía no hay versiones publicadas en GitHub.");
  assert.ok(filaActualizacion({ estado: "error" }).detalle, "siempre dice algo");
});

test("sin datos o en modo de prueba no se queda en blanco", () => {
  assert.equal(filaActualizacion(null).titulo, "Revisando…");
  assert.equal(filaActualizacion({ estado: "solo-instalada" }).titulo, "Solo en la app instalada");
  assert.ok(filaActualizacion({ estado: "inactivo" }).titulo);
});
