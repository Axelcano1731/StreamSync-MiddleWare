// 4.2 Panel simple: cuatro secciones más «Extras», con nombres visibles,
// sin mezclar inglés y sin quitar ninguna página.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import { SECCIONES, PAGINAS, tituloDe, seccionDe } from "../src/services/menu.js";

test("cuatro secciones y «Extras»", () => {
  assert.deepEqual(
    SECCIONES.map((s) => s.titulo),
    ["En vivo", "Alertas y sonidos", "Mis LIVE", "Ajustes", "Extras"],
  );
});

test("están todas las páginas del panel, cada una una sola vez", () => {
  // Las páginas que App.jsx sabe mostrar.
  const app = fs.readFileSync(new URL("../src/App.jsx", import.meta.url), "utf8");
  const enApp = [...app.matchAll(/case "([a-zA-Z]+)":/g)].map((m) => m[1]).sort();
  const enMenu = PAGINAS.map((p) => p.key).sort();
  assert.deepEqual(enMenu, enApp);
  assert.equal(new Set(enMenu).size, enMenu.length);
});

test("todos con nombre visible y sin inglés", () => {
  const ingles = /\b(dashboard|sticker sounds|overlays?|webhooks?|log|settings|live chat|games?|gift)\b/i;
  for (const p of PAGINAS) {
    assert.ok(p.label && p.label.length > 2, p.key);
    assert.ok(!ingles.test(p.label), `${p.key}: «${p.label}»`);
    assert.ok(!ingles.test(tituloDe(p.key)), `${p.key}: «${tituloDe(p.key)}»`);
  }
});

test("lo de siempre en «En vivo»; lo que se usa menos en «Extras»", () => {
  assert.equal(PAGINAS[0].key, "preparar");
  assert.equal(seccionDe("chat"), "envivo");
  assert.equal(seccionDe("stickers"), "alertas");
  assert.equal(seccionDe("minecraft"), "extras");
  assert.equal(seccionDe("misLives"), "mislives");
});
