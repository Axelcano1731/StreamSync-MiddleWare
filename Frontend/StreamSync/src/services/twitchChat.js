// services/twitchChat.js
//
// Chat de Twitch SOLO PARA LEER, para el «Chat unido» del panel.
// Entra como invitado anónimo (justinfan): no usa tu cuenta ni ninguna
// clave, y no puede escribir nada. Los mensajes solo se ven en tu panel:
// no pasan por StreamSync ni llegan a tus alertas o a lo que ve tu público.
const SERVIDOR = "wss://irc-ws.chat.twitch.tv:443";
const ESPERA_CANAL_MS = 10_000;

const DESESCAPAR = { s: " ", ":": ";", "\\": "\\", r: "\r", n: "\n" };
const desescapar = (v) => v.replace(/\\(.)/g, (_, c) => DESESCAPAR[c] ?? c);

export function canalValido(canal) {
  return /^[a-z0-9_]{3,25}$/.test(String(canal || "").trim().toLowerCase().replace(/^#/, ""));
}

export function limpiarCanal(canal) {
  return String(canal || "").trim().toLowerCase().replace(/^#/, "").replace(/^https?:\/\/(www\.)?twitch\.tv\//, "").replace(/\/.*$/, "");
}

// Una línea del chat de Twitch (protocolo IRC con etiquetas).
export function leerLinea(linea) {
  let resto = linea;
  const tags = {};
  if (resto.startsWith("@")) {
    const fin = resto.indexOf(" ");
    for (const par of resto.slice(1, fin).split(";")) {
      const eq = par.indexOf("=");
      if (eq > 0) tags[par.slice(0, eq)] = desescapar(par.slice(eq + 1));
    }
    resto = resto.slice(fin + 1);
  }
  let prefijo = "";
  if (resto.startsWith(":")) {
    const fin = resto.indexOf(" ");
    prefijo = resto.slice(1, fin);
    resto = resto.slice(fin + 1);
  }
  const dos = resto.indexOf(" :");
  const cabeza = dos >= 0 ? resto.slice(0, dos) : resto;
  const texto = dos >= 0 ? resto.slice(dos + 2) : "";
  const [comando, ...params] = cabeza.split(" ");
  return { tags, prefijo, comando, params, texto };
}

function insignias(tags) {
  const b = {};
  for (const par of (tags.badges || "").split(",")) {
    const [nombre] = par.split("/");
    if (nombre) b[nombre] = true;
  }
  return b;
}

// Un mensaje del chat listo para mostrar (o null si la línea no es uno).
export function mensajeDe(linea) {
  const m = leerLinea(linea);
  if (m.comando !== "PRIVMSG") return null;
  const usuario = m.prefijo.split("!")[0];
  let texto = m.texto;
  let accion = false;
  // /me llega como \u0001ACTION texto\u0001
  const SOH = String.fromCharCode(1);
  if (texto.startsWith(`${SOH}ACTION `) && texto.endsWith(SOH)) {
    texto = texto.slice(8, -1);
    accion = true;
  }
  const b = insignias(m.tags);
  return {
    plataforma: "twitch",
    id: m.tags.id || `${usuario}-${m.tags["tmi-sent-ts"] || Date.now()}`,
    usuario,
    nombre: m.tags["display-name"] || usuario,
    color: /^#[0-9a-f]{6}$/i.test(m.tags.color || "") ? m.tags.color : null,
    texto,
    accion,
    mod: m.tags.mod === "1" || !!b.moderator,
    sub: m.tags.subscriber === "1" || !!b.subscriber,
    vip: !!b.vip,
    streamer: !!b.broadcaster,
    at: Number(m.tags["tmi-sent-ts"]) || Date.now(),
  };
}

// Se conecta al chat de un canal y avisa cada mensaje. Se reconecta solo si
// se corta. Devuelve una función para desconectar.
//   alMensaje(mensaje)            cada mensaje
//   alEstado({ estado, texto })   conectando / conectado / sin-canal / cortado
export function conectarTwitch(canalCrudo, { alMensaje, alEstado, WebSocketImpl = globalThis.WebSocket, programar = setTimeout, cancelar = clearTimeout } = {}) {
  const canal = limpiarCanal(canalCrudo);
  let ws = null;
  let parado = false;
  let intento = 0;
  let timerReconexion = null;
  let timerCanal = null;

  const estado = (e, texto) => alEstado?.({ estado: e, texto, canal });

  const reconectar = (motivo) => {
    if (parado) return;
    cancelar(timerCanal);
    const espera = Math.min(30_000, 2000 * 2 ** Math.min(intento, 4));
    intento++;
    estado("cortado", `${motivo} Reintento en ${Math.round(espera / 1000)} s.`);
    timerReconexion = programar(abrir, espera);
  };

  function abrir() {
    if (parado) return;
    estado("conectando", `Conectando con el chat de ${canal}…`);
    try {
      ws = new WebSocketImpl(SERVIDOR);
    } catch (err) {
      reconectar(`No se pudo conectar con Twitch (${err.message}).`);
      return;
    }
    ws.onopen = () => {
      const invitado = `justinfan${10000 + Math.floor(Math.random() * 80000)}`;
      ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      ws.send("PASS SCHMOOPIIE");
      ws.send(`NICK ${invitado}`);
      ws.send(`JOIN #${canal}`);
      // Si el canal no existe, Twitch no contesta nada: se avisa a los 10 s.
      timerCanal = programar(() => estado("sin-canal", `No encontré el canal «${canal}» de Twitch. ¿Está bien escrito?`), ESPERA_CANAL_MS);
    };
    ws.onmessage = (ev) => {
      for (const linea of String(ev.data).split("\r\n")) {
        if (!linea) continue;
        if (linea.startsWith("PING")) {
          ws.send(linea.replace("PING", "PONG"));
          continue;
        }
        const m = leerLinea(linea);
        if (m.comando === "ROOMSTATE") {
          cancelar(timerCanal);
          intento = 0;
          estado("conectado", `Leyendo el chat de ${canal}.`);
        } else if (m.comando === "RECONNECT") {
          ws.close();
        } else if (m.comando === "NOTICE" && /suspended|banned|does not exist/i.test(m.texto)) {
          cancelar(timerCanal);
          estado("sin-canal", `Twitch dice: ${m.texto}`);
        } else if (m.comando === "PRIVMSG") {
          const msg = mensajeDe(linea);
          if (msg) alMensaje?.(msg);
        }
      }
    };
    ws.onclose = () => reconectar("Se cortó el chat de Twitch.");
    ws.onerror = () => {
      /* después llega onclose y se reintenta */
    };
  }

  if (!canalValido(canal)) {
    estado("sin-canal", "Escribe el nombre de tu canal de Twitch (letras, números y _).");
    return () => {};
  }
  abrir();
  return () => {
    parado = true;
    cancelar(timerReconexion);
    cancelar(timerCanal);
    if (ws) {
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* ya cerrado */
      }
    }
  };
}

// Junta el chat de TikTok (y Kick, si lo usas) con el de Twitch, del más
// nuevo al más viejo. filtro: "todos", "tiktok", "twitch" o "kick".
export function unirChats(tiktok = [], twitch = [], filtro = "todos") {
  const deTikTok = tiktok.map((m) => ({ ...m, plataforma: m.platform && m.platform !== "tiktok" ? m.platform : "tiktok", at: m._time || 0 }));
  return [...deTikTok, ...twitch]
    .filter((m) => filtro === "todos" || m.plataforma === filtro)
    .sort((a, b) => b.at - a.at);
}
