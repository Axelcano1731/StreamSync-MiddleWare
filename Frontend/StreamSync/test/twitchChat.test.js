// 4.1 Chat unido: leer el chat de Twitch (solo leer, como invitado).
import { test } from "node:test";
import assert from "node:assert/strict";
import { leerLinea, mensajeDe, conectarTwitch, limpiarCanal, canalValido } from "../src/services/twitchChat.js";

const LINEA =
  "@badge-info=;badges=moderator/1,subscriber/12;color=#FF4500;display-name=Fulano_Gamer;emotes=;id=abc-123;mod=1;subscriber=1;tmi-sent-ts=1766700000000;user-id=42 :fulano_gamer!fulano_gamer@fulano_gamer.tmi.twitch.tv PRIVMSG #axelgp :hola; qué tal \\s todo";

test("lee un mensaje con su nombre, color e insignias", () => {
  const m = mensajeDe(LINEA);
  assert.deepEqual(
    { ...m },
    {
      plataforma: "twitch",
      id: "abc-123",
      usuario: "fulano_gamer",
      nombre: "Fulano_Gamer",
      color: "#FF4500",
      texto: "hola; qué tal \\s todo",
      accion: false,
      mod: true,
      sub: true,
      vip: false,
      streamer: false,
      at: 1766700000000,
    },
  );
  assert.equal(leerLinea("@display-name=Ana\\sMaría :x PRIVMSG #c :hi").tags["display-name"], "Ana María");
});

test("/me y líneas que no son mensajes", () => {
  const me = mensajeDe(":ana!ana@ana.tmi.twitch.tv PRIVMSG #c :\u0001ACTION saluda\u0001");
  assert.equal(me.texto, "saluda");
  assert.equal(me.accion, true);
  assert.equal(mensajeDe(":tmi.twitch.tv 001 justinfan1 :Welcome"), null);
  assert.equal(mensajeDe("PING :tmi.twitch.tv"), null);
});

test("el canal se limpia y se revisa", () => {
  assert.equal(limpiarCanal(" https://www.twitch.tv/AxelGP/videos "), "axelgp");
  assert.equal(limpiarCanal("#AxelGP"), "axelgp");
  assert.equal(canalValido("axelgp"), true);
  assert.equal(canalValido("a b"), false);
  assert.equal(canalValido(""), false);
});

// WebSocket de mentira: guarda lo que se envía y deja simular a Twitch.
function fakeWs() {
  const abiertos = [];
  class FakeWS {
    constructor(url) {
      this.url = url;
      this.enviados = [];
      abiertos.push(this);
    }
    send(t) {
      this.enviados.push(t);
    }
    close() {
      this.cerrado = true;
      this.onclose?.();
    }
    llega(texto) {
      this.onmessage?.({ data: texto });
    }
  }
  return { FakeWS, abiertos };
}

function relojFalso() {
  const timers = [];
  return {
    programar: (fn, ms) => {
      const t = { fn, ms };
      timers.push(t);
      return t;
    },
    cancelar: (t) => {
      const i = timers.indexOf(t);
      if (i >= 0) timers.splice(i, 1);
    },
    timers,
  };
}

test("entra como invitado, solo lee, contesta PING y avisa cada mensaje", () => {
  const { FakeWS, abiertos } = fakeWs();
  const reloj = relojFalso();
  const mensajes = [];
  const estados = [];
  const parar = conectarTwitch("AxelGP", { WebSocketImpl: FakeWS, alMensaje: (m) => mensajes.push(m), alEstado: (e) => estados.push(e.estado), ...reloj });
  const ws = abiertos[0];
  assert.equal(ws.url, "wss://irc-ws.chat.twitch.tv:443");
  ws.onopen();
  assert.deepEqual(ws.enviados.slice(1, 3), ["PASS SCHMOOPIIE", ws.enviados[2]]);
  assert.match(ws.enviados[2], /^NICK justinfan\d+$/, "invitado anónimo, sin tu cuenta");
  assert.equal(ws.enviados[3], "JOIN #axelgp");
  ws.llega("@room-id=1 :tmi.twitch.tv ROOMSTATE #axelgp\r\n");
  assert.equal(estados.at(-1), "conectado");
  ws.llega(`${LINEA}\r\nPING :tmi.twitch.tv\r\n`);
  assert.equal(mensajes.length, 1);
  assert.equal(ws.enviados.at(-1), "PONG :tmi.twitch.tv");
  // Nunca manda PRIVMSG (no escribe en el chat).
  assert.ok(!ws.enviados.some((t) => t.startsWith("PRIVMSG")));
  parar();
});

test("si se corta, se reconecta solo; si el canal no existe, lo dice", () => {
  const { FakeWS, abiertos } = fakeWs();
  const reloj = relojFalso();
  const estados = [];
  const parar = conectarTwitch("axelgp", { WebSocketImpl: FakeWS, alEstado: (e) => estados.push(e), ...reloj });
  abiertos[0].onopen();
  abiertos[0].close();
  assert.equal(estados.at(-1).estado, "cortado");
  assert.match(estados.at(-1).texto, /Reintento en 2 s/);
  const reintento = reloj.timers.find((t) => t.ms === 2000);
  reintento.fn();
  assert.equal(abiertos.length, 2, "abrió otra conexión");
  abiertos[1].onopen();
  // Twitch no contesta el JOIN: a los 10 s, aviso de canal.
  reloj.timers.find((t) => t.ms === 10_000).fn();
  assert.equal(estados.at(-1).estado, "sin-canal");
  assert.match(estados.at(-1).texto, /No encontré el canal «axelgp»/);
  parar();
  assert.equal(abiertos[1].onclose, null, "al parar no se reconecta");
});

test("chat unido: TikTok, Kick y Twitch juntos, el más nuevo arriba, con filtro", async () => {
  const { unirChats } = await import("../src/services/twitchChat.js");
  const tiktok = [
    { uniqueId: "ana", comment: "hola", _time: 3000 },
    { uniqueId: "kik", comment: "desde kick", platform: "kick", _time: 1000 },
  ];
  const twitch = [{ plataforma: "twitch", usuario: "beto", texto: "buenas", at: 2000 }];
  assert.deepEqual(
    unirChats(tiktok, twitch).map((m) => [m.plataforma, m.at]),
    [
      ["tiktok", 3000],
      ["twitch", 2000],
      ["kick", 1000],
    ],
  );
  assert.deepEqual(unirChats(tiktok, twitch, "twitch").map((m) => m.usuario), ["beto"]);
  assert.deepEqual(unirChats(tiktok, twitch, "tiktok").map((m) => m.uniqueId), ["ana"]);
});
