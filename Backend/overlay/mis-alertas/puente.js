// /mis-alertas/_streamsync/puente.js
//
// Script de StreamSync que se agrega a TU página de alertas (después de
// alertas.js) cuando StreamSync la sirve. No cambia el diseño: usa las
// funciones de tu página (entra, sigue, muestra...) y solo agrega:
//   - frases, volumen y encendido desde el panel, al momento (sin recargar);
//   - orden: los regalos grandes primero, el mismo regalo de la misma persona
//     junto («x5») y ninguna alerta más de 30 segundos tarde;
//   - «saltar» y «pausar» desde el celular o el Stream Deck;
//   - avisar a StreamSync que la página está abierta («Preparar directo»).
// Si tu página no tiene la forma esperada, no hace nada (o solo lo primero)
// y la página funciona como siempre.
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
  // Desde cuántas monedas (en total) un regalo pasa primero.
  var regaloGrande = monedasValidas(ajustes.regaloGrande, 100);

  function monedasValidas(n, siNo) {
    n = Number(n);
    return isFinite(n) && n > 0 ? n : siNo;
  }

  // Cambios desde el panel: valen para la próxima alerta.
  socket.on('misAlertasConfig', function (cfg) {
    if (!cfg) return;
    if (cfg.textos) Object.assign(TEXTOS, cfg.textos);
    encendido = cfg.encendido !== false;
    apagadas = cfg.apagadas || {};
    regaloGrande = monedasValidas(cfg.regaloGrande, regaloGrande);
  });

  // «Preparar directo»: StreamSync sabe que tu página está abierta (y cuál).
  var pagina = '';
  try {
    pagina = decodeURIComponent(String((g.location && g.location.pathname) || '').split('/').pop());
  } catch (e) {}
  function presentarse() {
    socket.emit('getMisAlertasConfig', { pagina: pagina });
  }
  socket.on('connect', presentarse);
  if (socket.connected) presentarse();

  var entraDeLaPagina = entra;
  var conCola =
    typeof cola === 'object' &&
    cola &&
    typeof cola.splice === 'function' &&
    typeof sigue === 'function' &&
    typeof muestra === 'function' &&
    typeof ocupado === 'boolean';

  if (!conCola) {
    // Página con otra forma: solo encendido/apagado.
    entra = function (tipo, datos) {
      if (!encendido || apagadas[tipo]) return;
      return entraDeLaPagina(tipo, datos);
    };
    return;
  }

  // ---- Orden de las alertas ----
  var MAX_TARDE = 30000; // ninguna alerta sale más tarde que esto (ms)
  var EN_SALIR = 1000; // lo que tarda en verse desde que empieza (video + texto)
  var PARA_SALTAR = 800; // tu página muestra el texto a los 0,7 s como mucho
  var sigueDeLaPagina = sigue;
  var muestraDeLaPagina = muestra;
  var info = new WeakMap(); // datos de cada alerta en espera (sin tocar las de tu página)
  var pausadas = false;
  var pausaDesde = 0;
  var enPausa = 0;
  var actual = null; // la alerta que se ve: { termina, tipo, desde }

  var ahora = function () {
    return typeof performance !== 'undefined' && performance && performance.now ? performance.now() : Date.now();
  };
  // Reloj de la cola: no avanza mientras las alertas están en pausa.
  function reloj() {
    return ahora() - enPausa - (pausadas ? ahora() - pausaDesde : 0);
  }

  function cantidadDe(d) {
    return Number(d.repeatCount) || 1;
  }
  function monedasDe(d) {
    return (Number(d.diamondCount) || 0) * cantidadDe(d);
  }
  // Mismo regalo de la misma persona (solo regalos; seguidores y subs no).
  function claveDe(tipo, d) {
    var regalo = d.giftId != null && d.giftId !== '' ? d.giftId : d.giftName;
    if (regalo == null || regalo === '') return null;
    return tipo + '|' + String(d.uniqueId || '').toLowerCase() + '|' + String(regalo).toLowerCase();
  }

  // Tu página arma la alerta (con tus frases) y la deja en su cola, sin mostrarla.
  function anota(tipo, datos) {
    var antes = ocupado;
    var n = cola.length;
    ocupado = true;
    try {
      entraDeLaPagina(tipo, datos);
    } finally {
      ocupado = antes;
    }
    return cola.length > n ? cola[cola.length - 1] : null;
  }

  entra = function (tipo, datos) {
    if (!encendido || apagadas[tipo]) return;
    datos = datos || {};
    var t = reloj();
    var llegada = t;
    var clave = claveDe(tipo, datos);
    if (clave) {
      for (var i = 0; i < cola.length; i++) {
        var antes = info.get(cola[i]);
        if (antes && antes.clave === clave) {
          cola.splice(i, 1);
          llegada = antes.llegada;
          datos = Object.assign({}, antes.datos, datos, { repeatCount: cantidadDe(antes.datos) + cantidadDe(datos) });
          break;
        }
      }
    }
    var a = anota(tipo, datos);
    if (a) info.set(a, { clave: clave, datos: datos, llegada: llegada, ultima: t, monedas: monedasDe(datos) });
    if (!ocupado) sigue();
  };

  function grande(a) {
    var m = info.get(a).monedas;
    return m >= regaloGrande ? m : 0;
  }

  function ordena() {
    var t = reloj();
    for (var i = cola.length - 1; i >= 0; i--) {
      var s = info.get(cola[i]);
      if (!s) info.set(cola[i], (s = { clave: null, llegada: t, ultima: t, monedas: 0 }));
      // Ya saldría más de 30 s tarde: no sale.
      if (t - s.ultima > MAX_TARDE - EN_SALIR) {
        cola.splice(i, 1);
        if (g.console) console.info('StreamSync: una alerta llegó tarde (más de 30 s esperando) y no salió.');
      }
    }
    // Regalos grandes primero (el más grande antes); el resto, por orden de llegada.
    cola.sort(function (a, b) {
      return grande(b) - grande(a) || info.get(a).llegada - info.get(b).llegada;
    });
  }

  sigue = function () {
    actual = null;
    if (pausadas) {
      ocupado = false;
      return;
    }
    ordena();
    return sigueDeLaPagina.apply(this, arguments);
  };

  muestra = function (a) {
    var r = muestraDeLaPagina.apply(this, arguments);
    var v = a && typeof videos === 'object' && videos ? videos[a.tipo] : null;
    actual = v && typeof v.onended === 'function' ? { termina: v.onended, tipo: a.tipo, desde: ahora() } : null;
    return r;
  };

  function saltar(cual) {
    var a = actual;
    if (!a || (cual && cual !== a)) return; // ya terminó sola
    var falta = PARA_SALTAR - (ahora() - a.desde);
    // Recién empieza: se espera a que salga su texto para quitarlo también.
    if (falta > 0) {
      setTimeout(function () {
        saltar(a);
      }, falta);
      return;
    }
    actual = null;
    var s = typeof sonidos === 'object' && sonidos ? sonidos[a.tipo] : null;
    try {
      if (s && s.pause) s.pause();
    } catch (e) {}
    a.termina();
  }

  // Botones del celular / Stream Deck. Al conectar llega el estado de pausa.
  socket.on('alertControl', function (c) {
    if (!c) return;
    if (c.accion === 'saltar') saltar();
    if (typeof c.pausadas !== 'boolean' || c.pausadas === pausadas) return;
    if (c.pausadas) {
      pausaDesde = ahora();
      pausadas = true;
    } else {
      enPausa += ahora() - pausaDesde;
      pausadas = false;
      if (!ocupado) sigue();
    }
  });
})();
