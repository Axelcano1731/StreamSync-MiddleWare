import React from "react";
import { useStickerSounds } from "../context/stickerSoundsStore";

const NAV_ITEMS = [
  { key: "preparar", icon: "✅", label: "Preparar directo" },
  { key: "dashboard", icon: "📊", label: "Dashboard" },
  { key: "misLives", icon: "📈", label: "Mis LIVE" },
  { key: "simulator", icon: "🧪", label: "Simulador" },
  { key: "botones", icon: "📱", label: "Botones (Stream Deck)" },
  { key: "kick", icon: "🟢", label: "Kick" },
  { key: "chat", icon: "💬", label: "Chat unido" },
  { key: "stickers", icon: "🔊", label: "Sticker Sounds" },
  { key: "misAlertas", icon: "🎬", label: "Mis alertas (mi personaje)" },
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
  // Pastilla roja: stickers nuevos que todavía no tienen sonido.
  const { nuevosSinSonido } = useStickerSounds();
  const badges = { stickers: nuevosSinSonido };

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
            {badges[item.key] > 0 && (
              <span className="sidebar-badge" aria-label={`${badges[item.key]} stickers nuevos sin sonido`}>
                {badges[item.key] > 99 ? "99+" : badges[item.key]}
              </span>
            )}
            <span className="sidebar-tooltip">
              {item.label}
              {badges[item.key] > 0 && item.key === "stickers"
                ? ` · ${badges[item.key]} nuevo${badges[item.key] === 1 ? "" : "s"} sin sonido`
                : ""}
            </span>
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
