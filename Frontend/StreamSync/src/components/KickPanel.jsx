// components/KickPanel.jsx
//
// Conexión al chat de Kick. Va en su propia página del menú y NO depende de que
// TikTok esté conectado: las dos plataformas son independientes y se pueden
// tener a la vez. Sus eventos entran por el mismo motor, así que las alertas,
// el TTS y los overlays funcionan igual vengan de donde vengan.
import React, { useEffect, useState } from "react";
import socket from "../services/socketService";

const GUARDADO = "streamsync.kickChannel";

export default function KickPanel() {
  const [channel, setChannel] = useState(() => localStorage.getItem(GUARDADO) || "");
  const [status, setStatus] = useState("offline");
  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [ultimos, setUltimos] = useState([]);

  useEffect(() => {
    const onStatus = (s) => {
      setStatus(s?.status || "offline");
      if (s?.status === "error") {
        setError(s.message || "Error desconocido");
        setInfo(null);
      } else if (s?.status === "online") {
        setError(null);
        setInfo(s);
      } else if (s?.status === "offline" || s?.status === "ended") {
        setInfo(null);
      }
    };

    // Solo se pintan los mensajes marcados como de Kick, para poder comprobar de
    // un vistazo que la conexión está entregando de verdad.
    const onChat = (d) => {
      if (d?.platform !== "kick") return;
      setUltimos((prev) => [{ user: d.uniqueId, text: d.comment, t: Date.now() }, ...prev].slice(0, 8));
    };

    socket.on("kickStatus", onStatus);
    socket.on("chat", onChat);
    return () => {
      socket.off("kickStatus", onStatus);
      socket.off("chat", onChat);
    };
  }, []);

  const conectar = () => {
    const limpio = channel.trim().replace(/^@/, "");
    if (!limpio) return;
    localStorage.setItem(GUARDADO, limpio);
    setError(null);
    setStatus("connecting");
    socket.emit("connectToKick", limpio);
  };

  const desconectar = () => {
    socket.emit("disconnectFromKick");
    setStatus("offline");
    setInfo(null);
    setUltimos([]);
  };

  const conectado = status === "online" || status === "live";

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">🟢 Kick</div>
            <div className="panel-subtitle">
              Conecta el chat de tu canal de Kick. Funciona a la vez que TikTok.
            </div>
          </div>
        </div>

        <div className="input-group">
          <label htmlFor="kick-channel">Canal de Kick</label>
          <input
            id="kick-channel"
            className="input-field"
            type="text"
            placeholder="tu_canal"
            value={channel}
            disabled={conectado}
            onChange={(e) => setChannel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !conectado && conectar()}
          />
          <small style={{ opacity: 0.6 }}>
            El nombre que sale en tu URL: kick.com/<b>tu_canal</b>
          </small>
        </div>

        <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
          {!conectado ? (
            <button className="connect-btn" onClick={conectar} disabled={status === "connecting"}>
              {status === "connecting" ? "Conectando..." : "Conectar a Kick"}
            </button>
          ) : (
            <button className="connect-btn" onClick={desconectar}>
              Desconectar
            </button>
          )}
        </div>

        {error && (
          <div style={{ marginTop: 14, color: "#ef4444", fontSize: "0.9em" }}>⚠️ {error}</div>
        )}

        {info && (
          <div style={{ marginTop: 14, fontSize: "0.9em", opacity: 0.85 }}>
            Conectado a <b>{info.username}</b> · chatroom {info.chatroomId} ·{" "}
            {info.isLive ? `en vivo (${info.viewers} espectadores)` : "el canal no está en directo"}
          </div>
        )}

        {conectado && (
          <div style={{ marginTop: 18 }}>
            <div className="panel-subtitle" style={{ marginBottom: 8 }}>
              Últimos mensajes recibidos de Kick
            </div>
            {ultimos.length === 0 ? (
              <div style={{ opacity: 0.5, fontSize: "0.88em" }}>
                Esperando mensajes… (si el canal no está en directo, no llegará ninguno)
              </div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {ultimos.map((m) => (
                  <div key={m.t + m.user} style={{ fontSize: "0.88em" }}>
                    <b style={{ color: "#53fc18" }}>{m.user}</b>: {m.text}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
