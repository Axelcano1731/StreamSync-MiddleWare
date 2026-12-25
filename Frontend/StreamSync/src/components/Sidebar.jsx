import React from "react";

const NAV_ITEMS = [
  { key: "dashboard", icon: "📊", label: "Dashboard" },
  { key: "kick", icon: "🟢", label: "Kick" },
  { key: "chat", icon: "💬", label: "Chat" },
  { key: "stickers", icon: "🔊", label: "Sticker Sounds" },
  { key: "alerts", icon: "🔔", label: "Alertas" },
  { key: "entrances", icon: "👑", label: "Entradas de Superfans" },
  { key: "events", icon: "📋", label: "Eventos" },
  { key: "overlay", icon: "🎨", label: "Overlays" },
  { key: "automation", icon: "🧩", label: "Automatización" },
  { key: "minecraft", icon: "⛏️", label: "Minecraft" },
  { key: "games", icon: "🎮", label: "Juegos (Webhooks)" },
  { key: "giftMenu", icon: "🃏", label: "Menú de Regalos" },
  { key: "spotify", icon: "🎵", label: "Spotify" },
  { key: "wordle", icon: "🟩", label: "Wordle" },
];

const BOTTOM_ITEMS = [{ key: "settings", icon: "⚙️", label: "Configuración" }];

export default function Sidebar({ currentPage, onNavigate }) {
  return (
    <nav className="sidebar">
      <div className="sidebar-logo">S</div>

      <div className="sidebar-nav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.key}
            className={`sidebar-item ${currentPage === item.key ? "active" : ""}`}
            onClick={() => onNavigate(item.key)}
          >
            {item.icon}
            <span className="sidebar-tooltip">{item.label}</span>
          </button>
        ))}
      </div>

      <div className="sidebar-bottom">
        {BOTTOM_ITEMS.map((item) => (
          <button
            key={item.key}
            className={`sidebar-item ${currentPage === item.key ? "active" : ""}`}
            onClick={() => onNavigate(item.key)}
          >
            {item.icon}
            <span className="sidebar-tooltip">{item.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
