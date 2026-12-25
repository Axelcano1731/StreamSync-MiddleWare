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
  };
}

module.exports = { createUpdateOffer };
