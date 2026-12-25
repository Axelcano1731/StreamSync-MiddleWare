// updateOffer.js
//
// Cuándo ofrecer reiniciar para instalar una actualización ya descargada:
// nunca durante un LIVE. Si estás en vivo, se vuelve a mirar cada minuto y,
// si no termina, la actualización se instala sola al cerrar StreamSync.
//
//   isLive()      -> true si hay un LIVE en curso.
//   ask(info)     -> pregunta; devuelve true si la persona elige reiniciar.
//   install()     -> reinicia e instala.
//   onBlocked()   -> eligió reiniciar pero empezó un LIVE mientras leía:
//                    no se reinicia (se avisa que se instalará al cerrar).
//
// Y al CERRAR StreamSync: installOnQuit() dice si ya se puede instalar. No
// si hay un LIVE en curso (por ejemplo, si la cierras y la abres a mitad del
// directo): entonces se instala la próxima vez que la cierres sin LIVE.

function createUpdateOffer({
  isLive,
  ask,
  install,
  onBlocked = () => {},
  retryMs = 60 * 1000,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let pending = null; // la actualización descargada
  let offeredVersion = null; // ya se preguntó por esta versión: no insistir
  let timer = null;
  let asking = false;
  let quitDecision = null; // se decide una sola vez, al empezar a cerrar

  const liveNow = () => {
    try {
      return Boolean(isLive());
    } catch {
      return true; // ante la duda, no reiniciar
    }
  };

  function stop() {
    if (timer) clearTimer(timer);
    timer = null;
  }

  async function check() {
    timer = null;
    if (!pending || asking || offeredVersion === pending.version) return;
    if (liveNow()) {
      timer = setTimer(check, retryMs);
      timer?.unref?.();
      return;
    }

    asking = true;
    let wantsRestart = false;
    try {
      wantsRestart = await ask(pending);
    } finally {
      asking = false;
    }
    offeredVersion = pending.version;

    if (!wantsRestart) return;
    if (liveNow()) {
      onBlocked(pending);
      return;
    }
    install();
  }

  return {
    // Llamar cuando electron-updater termina de descargar.
    downloaded(info) {
      pending = info || {};
      stop();
      return check();
    },
    stop,
    // Llamar al empezar a cerrar StreamSync, ANTES de apagar el servidor
    // (apagado ya no sabe si estabas en vivo). Las siguientes llamadas
    // devuelven lo mismo.
    installOnQuit() {
      if (quitDecision === null) quitDecision = !liveNow();
      return quitDecision;
    },
  };
}

// Por qué no se pudo buscar o bajar una actualización, en español (se ve en
// Ajustes → «Actualizaciones»; antes solo salía en la consola).
function explicarErrorActualizacion(err) {
  const texto = [err?.code, err?.message, String(err ?? '')].filter(Boolean).join(' ');
  if (/No published versions/i.test(texto)) return 'todavía no hay versiones publicadas en GitHub.';
  if (/ENOSPC/i.test(texto)) return 'no hay espacio en el disco para bajarla.';
  if (/checksum|sha512|signature/i.test(texto)) return 'la descarga llegó dañada. Se vuelve a intentar en 30 minutos.';
  if (/\b(403|429)\b|rate limit/i.test(texto)) return 'GitHub limitó las consultas por un rato. Se vuelve a intentar en 30 minutos.';
  if (/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|net::ERR_/i.test(texto)) {
    return 'sin internet o GitHub no responde. Se vuelve a intentar en 30 minutos.';
  }
  return 'GitHub no respondió. Se vuelve a intentar en 30 minutos.';
}

module.exports = { createUpdateOffer, explicarErrorActualizacion };
