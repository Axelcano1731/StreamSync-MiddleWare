// components/ConnectPanel.jsx
import React from "react";

// Cuánto falta para el siguiente intento, en palabras.
function seconds(ms) {
  const s = Math.max(1, Math.round((ms || 0) / 1000));
  return s === 1 ? "1 segundo" : `${s} segundos`;
}

// Qué está pasando con la conexión, en español y sin palabras técnicas.
function ConnectionState({ statusInfo }) {
  const { status, message, nextRetryMs, nextCheckMs, username } = statusInfo || {};

  if (status === "waiting") {
    return (
      <div className="connect-state waiting">
        <strong>⏳ Esperando a que salgas en vivo{username ? ` como @${username}` : ""}</strong>
        <span>
          StreamSync revisa cada {seconds(nextCheckMs || 30000)} y se conecta sola
          en cuanto empieces. No tienes que tocar nada.
        </span>
      </div>
    );
  }
  if (status === "connecting") {
    return (
      <div className="connect-state waiting">
        <strong>🔌 Conectando con tu LIVE…</strong>
      </div>
    );
  }
  if (status === "ended") {
    return (
      <div className="connect-state">
        <strong>📴 El LIVE terminó.</strong>
      </div>
    );
  }
  if (status === "error") {
    return (
      <div className="connect-state error">
        <strong>{message || "No se pudo conectar."}</strong>
        {nextRetryMs ? <span>Próximo intento en {seconds(nextRetryMs)}.</span> : null}
      </div>
    );
  }
  return null;
}

export default function ConnectPanel({
  username,
  setUsername,
  connectToTikTok,
  disconnectFromTikTok,
  statusInfo,
  autoConnect,
  setAutoConnect,
}) {
  const handleKeyDown = (e) => {
    if (e.key === "Enter") connectToTikTok();
  };

  const status = statusInfo?.status;
  // Está esperando o reintentando por su cuenta: se puede parar.
  const working = status === "waiting" || status === "connecting" || status === "error";

  return (
    <div className="connect-panel">
      <div className="connect-card">
        <div className="connect-icon">📡</div>
        <h2>Conecta tu cuenta</h2>
        <p>
          Introduce tu nombre de usuario de TikTok para conectar con tu
          transmisión en vivo.
        </p>
        <ConnectionState statusInfo={statusInfo} />
        <div className="input-group">
          <label htmlFor="username-input">Nombre de usuario</label>
          <input
            id="username-input"
            className="input-field"
            type="text"
            placeholder="usuario_tiktok"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <label className="connect-auto">
          <input
            type="checkbox"
            checked={autoConnect !== false}
            onChange={(e) => setAutoConnect?.(e.target.checked)}
          />
          <span>
            <strong>Conectar sola</strong>
            <small>Al abrir StreamSync se conecta con este usuario y espera tu LIVE.</small>
          </span>
        </label>
        <button className="connect-btn" onClick={connectToTikTok}>
          Conectar y Verificar
        </button>
        {working && (
          <button className="connect-stop" onClick={disconnectFromTikTok}>
            Dejar de esperar
          </button>
        )}
      </div>
    </div>
  );
}
