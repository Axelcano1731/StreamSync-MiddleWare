// components/TopBar.jsx
import React from "react";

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
