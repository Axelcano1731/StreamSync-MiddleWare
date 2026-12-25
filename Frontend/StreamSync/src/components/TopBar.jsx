// components/TopBar.jsx
import React from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";

// Abre la carpeta donde se guarda cada LIVE. En la app de escritorio se abre
// el Explorador; si el panel está en el navegador, se muestra dónde está.
async function abrirCarpetaLives() {
  if (window.streamsync?.abrirCarpetaLives) {
    try {
      const res = await window.streamsync.abrirCarpetaLives();
      if (!res?.ok) avisar(res?.error || "No se pudo abrir la carpeta de tus LIVE.", "error");
    } catch {
      avisar("No se pudo abrir la carpeta de tus LIVE.", "error");
    }
    return;
  }
  socket.timeout(5000).emit("getLivesFolder", (err, res) => {
    if (err || !res?.path) avisar("StreamSync no responde: no se pudo saber dónde están tus LIVE.", "error");
    else avisar(`Tus LIVE se guardan en: ${res.path}`, "info");
  });
}

export default function TopBar({ status, username, disconnectFromTikTok, pageTitle }) {
  const statusLabels = {
    online: "EN VIVO",
    offline: "Desconectado",
    waiting: "Esperando LIVE",
    connecting: "Conectando…",
    reconnecting: "Reconectando...",
    ended: "Stream finalizado",
    error: "Error",
  };
  // Mientras espera o reintenta sola también se puede parar.
  const canStop = status && status !== "offline";

  return (
    <div className="top-bar">
      <div className="topbar-left">
        <span className="topbar-title">{pageTitle || "Dashboard"}</span>
      </div>

      <div className="topbar-right">
        <button className="btn topbar-folder" onClick={abrirCarpetaLives} title="Cada LIVE queda guardado con sus eventos y un resumen por minuto que se abre en Excel">
          📁 Abrir carpeta de mis LIVE
        </button>

        {canStop && username && (
          <span style={{ fontSize: "0.85em", color: "var(--text-secondary)" }}>
            @{username}
          </span>
        )}

        <div className={`status-badge ${status}`}>
          <span className="status-dot"></span>
          {statusLabels[status] || status}
        </div>

        {canStop && (
          <button className="btn btn-danger" onClick={disconnectFromTikTok}>
            Desconectar
          </button>
        )}
      </div>
    </div>
  );
}
