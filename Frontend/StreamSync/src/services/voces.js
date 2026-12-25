// services/voces.js
//
// Elegir la voz de la lectura del chat sin depender de que la lista de voces
// llegue al abrir StreamSync. Antes, si no había internet en ese momento (por
// ejemplo, recién prendida la PC), la voz quedaba muda toda la sesión.
export const VOZ_POR_DEFECTO = "es-MX-DaliaNeural";

// "es-MX-DaliaNeural" -> "Dalia"
function nombreCorto(shortName) {
  const parte = String(shortName).split("-").slice(2).join("-");
  return parte.replace(/(Multilingual)?Neural$/i, "") || shortName;
}

// Para empezar a hablar ya: la voz guardada o Dalia (no hace falta la lista).
export function vozInicial(guardada) {
  const shortName = guardada || VOZ_POR_DEFECTO;
  return { shortName, name: nombreCorto(shortName), locale: shortName.split("-").slice(0, 2).join("-"), gender: "" };
}

// Con la lista: la guardada; si ya no existe, Dalia; si no, la primera en español.
export function elegirVoz(lista, guardada) {
  if (!Array.isArray(lista) || !lista.length) return null;
  return (
    (guardada && lista.find((v) => v.shortName === guardada)) ||
    lista.find((v) => v.shortName === VOZ_POR_DEFECTO) ||
    lista.find((v) => v.locale?.startsWith("es")) ||
    lista[0]
  );
}

// Pide la lista; si falla, avisa (alFallar) y la vuelve a pedir sola cada
// `esperaMs` hasta que llega. Devuelve una función para dejar de pedirla.
export function cargarVoces({
  pedir,
  alCargar,
  alFallar,
  esperaMs = 15000,
  programar = (fn, ms) => setTimeout(fn, ms),
  cancelar = (id) => clearTimeout(id),
}) {
  let timer = null;
  let parado = false;
  let intentos = 0;
  const intentar = () => {
    timer = null;
    intentos++;
    Promise.resolve()
      .then(pedir)
      .then((lista) => {
        if (parado) return;
        if (!Array.isArray(lista) || !lista.length) throw new Error("la lista de voces llegó vacía");
        alCargar(lista);
      })
      .catch((err) => {
        if (parado) return;
        alFallar(err, intentos);
        timer = programar(intentar, esperaMs);
      });
  };
  intentar();
  return () => {
    parado = true;
    if (timer != null) cancelar(timer);
  };
}
