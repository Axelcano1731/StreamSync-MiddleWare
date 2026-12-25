// components/ChatPanel.jsx
//
// «Chat unido»: el chat de TikTok y el de Twitch en una sola ventana.
// Solo para ti y solo para leer: no se puede escribir, y nada de esto sale
// en tus alertas ni en lo que ve tu público.
import React, { useRef, useEffect, useState, useCallback } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";
import { useTwitchChat } from "../hooks/useTwitchChat";
import { unirChats } from "../services/twitchChat";

function formatTime(ts) {
  return new Date(ts || Date.now()).toLocaleTimeString("es", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

const NOMBRE = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick" };
const FILTROS = [
  { clave: "todos", texto: "Todos" },
  { clave: "tiktok", texto: "TikTok" },
  { clave: "twitch", texto: "Twitch" },
];
const PUNTO = { conectado: "🟢", conectando: "🟡", cortado: "🟡", "sin-canal": "⚪" };

function pedir(evento, datos) {
  return new Promise((resolve) => {
    const responder = (err, res) => resolve(err ? { ok: false, error: "StreamSync no responde. Revisa que la app siga abierta." } : res);
    if (datos === undefined) socket.timeout(8000).emit(evento, responder);
    else socket.timeout(8000).emit(evento, datos, responder);
  });
}

function MensajeTikTok({ msg }) {
  return (
    <div className="chat-message chat-message-full">
      <div className="chat-avatar">{msg.profilePic ? <img src={msg.profilePic} alt="" /> : "👤"}</div>
      <div className="chat-body">
        <div className="chat-meta-row">
          <span className={`chat-plataforma chat-plataforma-${msg.plataforma}`}>{NOMBRE[msg.plataforma] || msg.plataforma}</span>
          <span className="chat-username">@{msg.uniqueId}</span>
          {msg.isModerator && <span className="user-badge mod-badge">MOD</span>}
          {msg.isSubscriber && <span className="user-badge sub-badge">SUB</span>}
          {msg.topFanLevel > 0 && <span className="user-badge fan-badge">Fan Lv.{msg.topFanLevel}</span>}
          {msg.followRole > 0 && <span className="user-badge follow-badge">Siguiendo</span>}
          <span className="chat-time">{formatTime(msg._time)}</span>
        </div>
        {msg.comment && <span className="chat-text">{msg.comment}</span>}
        {Array.isArray(msg.stickers) && msg.stickers.length > 0 && (
          <div className="chat-stickers">
            {msg.stickers.map((st, si) =>
              st.emoteImage ? <img key={si} className="chat-sticker-img" src={st.emoteImage} alt="sticker" loading="lazy" /> : null,
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function MensajeTwitch({ msg }) {
  return (
    <div className="chat-message chat-message-full">
      <div className="chat-avatar" aria-hidden="true">
        <span className="chat-color" style={{ background: msg.color || "var(--color-purple)" }} />
      </div>
      <div className="chat-body">
        <div className="chat-meta-row">
          <span className="chat-plataforma chat-plataforma-twitch">Twitch</span>
          <span className="chat-username">{msg.nombre}</span>
          {msg.streamer && <span className="user-badge mod-badge">TÚ</span>}
          {msg.mod && <span className="user-badge mod-badge">MOD</span>}
          {msg.vip && <span className="user-badge fan-badge">VIP</span>}
          {msg.sub && <span className="user-badge sub-badge">SUB</span>}
          <span className="chat-time">{formatTime(msg.at)}</span>
        </div>
        <span className={`chat-text ${msg.accion ? "chat-accion" : ""}`}>{msg.texto}</span>
      </div>
    </div>
  );
}

function CanalTwitch({ canal, alGuardar, estado }) {
  const [texto, setTexto] = useState(canal);
  useEffect(() => setTexto(canal), [canal]);
  const guardar = async () => {
    const res = await pedir("updateChatUnido", { canal: texto });
    if (!res?.ok) avisar(res?.error || "No se pudo guardar el canal.", "error", "chat-canal");
    else alGuardar(res.twitch.canal);
  };
  return (
    <div className="chat-twitch">
      <label className="chat-twitch-campo">
        Tu canal de Twitch
        <input className="form-input" value={texto} placeholder="por ejemplo: axelgp" maxLength={60} onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => e.key === "Enter" && guardar()} />
      </label>
      {texto.trim().toLowerCase() !== canal && (
        <button className="btn btn-chico btn-primary" onClick={guardar}>
          Guardar
        </button>
      )}
      <span className="chat-twitch-estado">
        {PUNTO[estado.estado] || "⚪"} {estado.texto}
      </span>
    </div>
  );
}

export default function ChatPanel({ events, tiktokConectado }) {
  const chats = events?.chats || [];
  const feedRef = useRef(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [filtro, setFiltro] = useState("todos");
  const [canal, setCanal] = useState(null);
  const twitch = useTwitchChat(canal);

  useEffect(() => {
    pedir("verChatUnido").then((res) => setCanal(res?.ok ? res.twitch.canal : ""));
  }, []);

  const lista = unirChats(chats, twitch.mensajes, filtro);

  useEffect(() => {
    if (autoScroll && feedRef.current) feedRef.current.scrollTop = 0;
  }, [lista.length, autoScroll]);

  const handleScroll = useCallback(() => {
    if (!feedRef.current) return;
    setAutoScroll(feedRef.current.scrollTop > -50);
  }, []);

  return (
    <div className="panel page-enter chat-panel-full">
      <div className="panel-header">
        <div>
          <div className="panel-title">💬 Chat unido</div>
          <div className="panel-subtitle">TikTok y Twitch juntos. Solo lectura y solo para ti: no sale en tus alertas.</div>
        </div>
        <button
          className={`autoscroll-btn ${autoScroll ? "active" : ""}`}
          onClick={() => setAutoScroll((v) => !v)}
          title={autoScroll ? "Bajando solo con cada mensaje" : "Pausado: no se mueve"}
        >
          {autoScroll ? "🟢 En vivo" : "⏸ Pausado"}
        </button>
      </div>

      {canal !== null && <CanalTwitch canal={canal} alGuardar={setCanal} estado={twitch.estado} />}
      {!tiktokConectado && <div className="sim-hint">TikTok no está conectado: aquí solo verás Twitch hasta que conectes tu LIVE.</div>}

      <div className="chat-filtros" role="group" aria-label="Qué chat ver">
        {FILTROS.map((f) => (
          <button key={f.clave} className={`btn btn-chico ${filtro === f.clave ? "btn-primary" : ""}`} onClick={() => setFiltro(f.clave)}>
            {f.texto}
          </button>
        ))}
      </div>

      <div className="chat-feed chat-feed-full" ref={feedRef} onScroll={handleScroll}>
        {lista.length > 0 ? (
          lista.map((msg) =>
            msg.plataforma === "twitch" ? <MensajeTwitch key={`tw-${msg.id}`} msg={msg} /> : <MensajeTikTok key={`tt-${msg._time}-${msg.uniqueId}-${msg.comment}`} msg={msg} />,
          )
        ) : (
          <div className="empty-state">
            <div className="empty-state-icon">💬</div>
            <div className="empty-state-text">Los mensajes de TikTok y Twitch aparecerán aquí en tiempo real</div>
          </div>
        )}
      </div>
    </div>
  );
}
