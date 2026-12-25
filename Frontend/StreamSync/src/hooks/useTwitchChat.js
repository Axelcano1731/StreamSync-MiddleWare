// hooks/useTwitchChat.js
//
// Lee el chat de tu canal de Twitch (solo lectura, como invitado) mientras
// la página del chat está abierta.
import { useEffect, useState } from "react";
import { conectarTwitch } from "../services/twitchChat";

const MAX_MENSAJES = 100;

export function useTwitchChat(canal) {
  const [mensajes, setMensajes] = useState([]);
  const [estado, setEstado] = useState({ estado: canal ? "conectando" : "sin-canal", texto: "" });

  useEffect(() => {
    setMensajes([]);
    if (!canal) {
      setEstado({ estado: "sin-canal", texto: "Escribe tu canal de Twitch para verlo aquí." });
      return undefined;
    }
    return conectarTwitch(canal, {
      alEstado: setEstado,
      alMensaje: (m) => setMensajes((prev) => [m, ...prev].slice(0, MAX_MENSAJES)),
    });
  }, [canal]);

  return { mensajes, estado };
}
