// /mis-alertas/_streamsync/puente.js
//
// Script de StreamSync que se agrega a TU página de alertas (después de
// alertas.js) cuando StreamSync la sirve. No cambia el diseño: usa las
// funciones de tu página (entra, muestra...) y solo agrega:
//   - frases, volumen y encendido desde el panel, al momento (sin recargar).
// Si tu página no tiene la forma esperada, no hace nada y la página
// funciona como siempre.
(function () {
  'use strict';
  var g = typeof globalThis !== 'undefined' ? globalThis : window;
  var listo =
    typeof entra === 'function' &&
    typeof TEXTOS === 'object' &&
    typeof socket === 'object' &&
    socket &&
    typeof socket.on === 'function';
  if (!listo) {
    if (g.console) console.warn('StreamSync: esta página no tiene la forma esperada; funciona como siempre.');
    return;
  }

  var ajustes = typeof STREAMSYNC_AJUSTES === 'object' && STREAMSYNC_AJUSTES ? STREAMSYNC_AJUSTES : {};
  var encendido = ajustes.encendido !== false;
  var apagadas = ajustes.apagadas || {};

  // Cambios desde el panel: valen para la próxima alerta.
  socket.on('misAlertasConfig', function (cfg) {
    if (!cfg) return;
    if (cfg.textos) Object.assign(TEXTOS, cfg.textos);
    encendido = cfg.encendido !== false;
    apagadas = cfg.apagadas || {};
  });

  // Alertas apagadas (todas o de un tipo): no entran a la cola.
  var entraDeLaPagina = entra;
  entra = function (tipo, datos) {
    if (!encendido || apagadas[tipo]) return;
    return entraDeLaPagina(tipo, datos);
  };
})();
