// components/SpotifyPanel.jsx
import React, { useState, useEffect } from "react";
import socket from "../services/socketService";

const params = new URLSearchParams(window.location.search);
const backendPort = params.get('backendPort') || '3000';
// Spotify ya no acepta "localhost" como Redirect URI: exige la IP de loopback.
const API_BASE = `http://127.0.0.1:${backendPort}/api/spotify`;

const MUSIC_CMDS = [
  { key: "request", label: "🎶 !pedir / !sr", desc: "Añade la canción a la cola, sin cortar la que suena", cooldown: true },
  { key: "play", label: "▶️ !play", desc: "Reproduce YA y corta la canción actual" },
  { key: "skip", label: "⏭️ !skip / !saltar", desc: "Salta a la siguiente canción" },
  { key: "nowPlaying", label: "🎵 !song / !np", desc: "Muestra qué está sonando" },
];

const MUSIC_GROUPS = [
  { key: "moderators", label: "🛡️ Moderadores" },
  { key: "subscribers", label: "⭐ Suscriptores" },
  { key: "followers", label: "➕ Seguidores" },
  { key: "fansClub", label: "💖 Club de Fans" },
];

// Quién puede usar cada comando de música: encendido/apagado, grupos
// (todos, mods, subs, seguidores, fans) y una lista de usuarios concretos.
function MusicPermissions() {
  const [cmds, setCmds] = useState(null);
  const [draft, setDraft] = useState({});

  useEffect(() => {
    const onCmds = (c) => c && setCmds(c);
    socket.emit("getMusicCommands", onCmds);
    socket.on("musicCommands", onCmds);
    return () => socket.off("musicCommands", onCmds);
  }, []);

  if (!cmds) return null;

  const patch = (key, changes) => {
    const merged = { ...cmds[key], ...changes };
    setCmds({ ...cmds, [key]: merged });
    socket.emit("updateMusicCommands", { [key]: merged });
  };

  const toggleGroup = (key, group) => {
    const a = cmds[key].audience || {};
    if (group === "everyone") {
      patch(key, {
        audience: { everyone: true, moderators: false, subscribers: false, followers: false, fansClub: false },
      });
    } else {
      patch(key, { audience: { ...a, everyone: false, [group]: !a[group] } });
    }
  };

  const addUser = (key) => {
    const name = (draft[key] || "").trim().replace(/^@/, "");
    if (!name) return;
    const list = cmds[key].allowedUsers || [];
    if (!list.some((u) => u.toLowerCase() === name.toLowerCase())) {
      patch(key, { allowedUsers: [...list, name] });
    }
    setDraft((d) => ({ ...d, [key]: "" }));
  };

  const removeUser = (key, name) =>
    patch(key, { allowedUsers: (cmds[key].allowedUsers || []).filter((u) => u !== name) });

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">🔐 Permisos de los comandos</div>
          <div className="panel-subtitle">
            Elige quién puede usar cada comando: un grupo, o solo personas concretas
          </div>
        </div>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {MUSIC_CMDS.map((c) => {
          const cmd = cmds[c.key] || {};
          const a = cmd.audience || {};
          const users = cmd.allowedUsers || [];
          return (
            <div className="alert-config-card" key={c.key} style={{ opacity: cmd.enabled ? 1 : 0.7 }}>
              <div className="config-row">
                <div>
                  <div style={{ fontWeight: 700 }}>{c.label}</div>
                  <div style={{ fontSize: "0.78em", color: "var(--text-muted)" }}>{c.desc}</div>
                </div>
                <label className="toggle">
                  <input type="checkbox" checked={!!cmd.enabled}
                    onChange={(e) => patch(c.key, { enabled: e.target.checked })} />
                  <span className="toggle-slider"></span>
                </label>
              </div>

              {cmd.enabled && (
                <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
                  <div>
                    <div style={{ fontSize: "0.75em", color: "var(--text-muted)", marginBottom: 6 }}>
                      Quién puede usarlo
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <button type="button" className={`filter-tab ${a.everyone ? "active" : ""}`}
                        onClick={() => toggleGroup(c.key, "everyone")}>
                        👥 Todos
                      </button>
                      {MUSIC_GROUPS.map((g) => (
                        <button key={g.key} type="button"
                          className={`filter-tab ${!a.everyone && a[g.key] ? "active" : ""}`}
                          onClick={() => toggleGroup(c.key, g.key)}>
                          {g.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <div style={{ fontSize: "0.75em", color: "var(--text-muted)", marginBottom: 6 }}>
                      Personas concretas que siempre pueden (usuario de TikTok)
                    </div>
                    <div style={{ display: "flex", gap: 8 }}>
                      <input className="input-field" placeholder="@usuario" value={draft[c.key] || ""}
                        onChange={(e) => setDraft((d) => ({ ...d, [c.key]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && addUser(c.key)} />
                      <button type="button" className="btn" onClick={() => addUser(c.key)}>Añadir</button>
                    </div>
                    {users.length > 0 && (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                        {users.map((u) => (
                          <span key={u} className="filter-tab active"
                            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                            @{u}
                            <button type="button" onClick={() => removeUser(c.key, u)} title="Quitar"
                              style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", padding: 0 }}>
                              ✕
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {c.cooldown && (
                    <div className="config-row">
                      <span className="config-label">⏱️ Espera entre peticiones (segundos)</span>
                      <input className="input-field" type="number" min="0" style={{ width: 90 }}
                        value={cmd.cooldownSec ?? 30}
                        onChange={(e) => patch(c.key, { cooldownSec: Math.max(0, Number(e.target.value) || 0) })} />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function SpotifyPanel() {
  const [clientId, setClientId] = useState(
    localStorage.getItem("spotifyClientId") || ""
  );
  const [status, setStatus] = useState({ isConnected: false });
  const [nowPlaying, setNowPlaying] = useState(null);
  const [commandLog, setCommandLog] = useState([]);

  // Fetch Spotify status
  useEffect(() => {
    socket.emit("getSpotifyStatus", (s) => {
      if (s) setStatus(s);
    });

    socket.on("spotifyStatus", (s) => setStatus(s));
    socket.on("nowPlaying", (track) => setNowPlaying(track));
    socket.on("chatResponse", (data) => {
      setCommandLog((prev) => [data, ...prev].slice(0, 10));
    });

    // Poll status + now playing. El estado también se consulta periódicamente
    // porque el backend no avisa cuando termina el login en la ventana emergente.
    const interval = setInterval(() => {
      socket.emit("getSpotifyStatus", (s) => {
        if (s) setStatus(s);
      });
      socket.emit("getSpotifyNowPlaying", (track) => {
        if (track) setNowPlaying(track);
      });
    }, 3000);

    return () => {
      clearInterval(interval);
      socket.off("spotifyStatus");
      socket.off("nowPlaying");
      socket.off("chatResponse");
    };
  }, []);

  const connectSpotify = () => {
    if (!clientId.trim()) return;
    localStorage.setItem("spotifyClientId", clientId.trim());
    window.open(
      `${API_BASE}/login?clientId=${encodeURIComponent(clientId.trim())}`,
      "_blank",
      "width=500,height=700"
    );
  };

  const skipSong = async () => {
    try {
      await fetch(`${API_BASE}/skip`, { method: "POST" });
    } catch (err) {
      console.error("Skip error:", err);
    }
  };

  const togglePlay = async () => {
    try {
      await fetch(`${API_BASE}/toggle`, { method: "POST" });
    } catch (err) {
      console.error("Toggle error:", err);
    }
  };

  const disconnect = async () => {
    try {
      await fetch(`${API_BASE}/disconnect`, { method: "POST" });
      setStatus({ isConnected: false });
      setNowPlaying(null);
    } catch (err) {
      console.error("Disconnect error:", err);
    }
  };

  return (
    <div className="page-enter">
      {/* Connection */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">🎵 Spotify</div>
            <div className="panel-subtitle">
              Conecta Spotify para que el chat controle la música
            </div>
          </div>
          <div
            className={`status-badge ${
              status.isConnected ? "online" : "offline"
            }`}
          >
            <span className="status-dot"></span>
            {status.isConnected ? "Conectado" : "Desconectado"}
          </div>
        </div>

        {!status.isConnected ? (
          <div style={{ maxWidth: 500 }}>
            <div className="input-group">
              <label>Spotify Client ID</label>
              <input
                className="input-field"
                type="text"
                placeholder="Tu Client ID de Spotify"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              />
            </div>
            <p
              style={{
                fontSize: "0.8em",
                color: "var(--text-muted)",
                marginBottom: 16,
                lineHeight: 1.6,
              }}
            >
              📋 <strong>Es gratis</strong>. Ve a{" "}
              <a
                href="https://developer.spotify.com/dashboard"
                target="_blank"
                rel="noreferrer"
                style={{ color: "var(--color-green)" }}
              >
                developer.spotify.com/dashboard
              </a>
              , crea una app, copia el <strong>Client ID</strong> y pégalo
              aquí. En la app de Spotify, agrega{" "}
              <code
                style={{
                  background: "var(--bg-input)",
                  padding: "2px 6px",
                  borderRadius: 4,
                }}
              >
                {API_BASE}/callback
              </code>{" "}
              como Redirect URI.
            </p>
            <button className="btn btn-primary" onClick={connectSpotify}>
              🔗 Conectar con Spotify
            </button>
          </div>
        ) : (
          <div>
            {/* Now Playing */}
            {nowPlaying && nowPlaying.isPlaying && (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 16,
                  background: "var(--bg-glass)",
                  padding: 16,
                  borderRadius: "var(--radius-md)",
                  marginBottom: 16,
                }}
              >
                {nowPlaying.albumArt && (
                  <img
                    src={nowPlaying.albumArt}
                    alt="Album"
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: 8,
                      objectFit: "cover",
                    }}
                  />
                )}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 700,
                      fontSize: "1em",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {nowPlaying.name}
                  </div>
                  <div
                    style={{
                      fontSize: "0.85em",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {nowPlaying.artist}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button className="btn" onClick={togglePlay}>
                    ⏯️
                  </button>
                  <button className="btn" onClick={skipSong}>
                    ⏭️
                  </button>
                </div>
              </div>
            )}

            {/* Chat Commands Docs */}
            <div
              className="alert-config-card"
              style={{ marginBottom: 16 }}
            >
              <div className="alert-config-header">
                <div className="alert-config-title">
                  <span>💬</span> Comandos del Chat
                </div>
              </div>
              <table
                style={{
                  width: "100%",
                  fontSize: "0.85em",
                  borderCollapse: "collapse",
                }}
              >
                <tbody>
                  {[
                    ["!pedir <canción> (o !sr)", "Añade una canción a la cola"],
                    ["!play <canción>", "Reproduce YA una canción (corta la actual)"],
                    ["!song / !np", "Muestra la canción actual"],
                    ["!skip", "Salta a la siguiente canción"],
                  ].map(([cmd, desc]) => (
                    <tr
                      key={cmd}
                      style={{
                        borderBottom: "1px solid var(--border-subtle)",
                      }}
                    >
                      <td
                        style={{
                          padding: "8px 12px",
                          fontWeight: 600,
                          color: "var(--accent-secondary)",
                          fontFamily: "monospace",
                        }}
                      >
                        {cmd}
                      </td>
                      <td
                        style={{
                          padding: "8px 12px",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {desc}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <button className="btn btn-danger" onClick={disconnect}>
              Desconectar Spotify
            </button>
          </div>
        )}
      </div>

      <MusicPermissions />

      {/* Command Log */}
      {commandLog.length > 0 && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">📋 Registro de comandos</div>
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              maxHeight: 300,
              overflowY: "auto",
            }}
          >
            {commandLog.map((log, i) => (
              <div
                key={i}
                style={{
                  padding: "6px 10px",
                  fontSize: "0.85em",
                  color: "var(--text-secondary)",
                  borderBottom: "1px solid var(--border-subtle)",
                }}
              >
                {log.message}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
