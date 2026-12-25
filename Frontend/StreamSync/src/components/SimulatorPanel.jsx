// components/SimulatorPanel.jsx
//
// Simulador: botones para probar alertas, sonidos y voz sin estar en vivo.
// Los eventos salen con prueba: true y no cuentan en estadísticas, metas, el
// registro del LIVE ni la biblioteca de stickers.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";
import { BACKEND_URL } from "../services/backend";

const DEFAULT_GIFTS = [
  { id: "5655", name: "Rose", diamonds: 1 },
  { id: "11046", name: "Galaxy", diamonds: 1000 },
];

const BUTTONS = [
  { kind: "follow", icon: "➕", label: "Seguidor" },
  { kind: "gift", icon: "🎁", label: "Regalo", usesGift: true },
  { kind: "combo", icon: "🔁", label: "Combo ×5", usesGift: true },
  { kind: "subscribe", icon: "⭐", label: "Suscripción" },
  { kind: "sticker", icon: "🎟️", label: "Sticker" },
  { kind: "likes", icon: "❤️", label: "Lluvia de likes" },
  { kind: "chat", icon: "💬", label: "Comentario (voz)" },
  { kind: "share", icon: "↪️", label: "Compartido" },
];

const KIND_NAMES = { full: "Directo de prueba", likes: "Lluvia de likes", combo: "Combo" };

export default function SimulatorPanel({ status }) {
  const [sim, setSim] = useState({ running: false, kind: null, done: 0, total: 0 });
  const [catalog, setCatalog] = useState([]);
  const [alertGifts, setAlertGifts] = useState([]);
  const [giftId, setGiftId] = useState(DEFAULT_GIFTS[0].id);
  const [comment, setComment] = useState("");

  const enVivo = status === "online" || status === "reconnecting";

  useEffect(() => {
    const onStatus = (s) => s && setSim(s);
    socket.on("simulation", onStatus);
    socket.emit("getSimulationStatus", onStatus);
    return () => socket.off("simulation", onStatus);
  }, []);

  // Regalos para elegir: los que tienen alerta propia, los del catálogo de
  // TikTok (si ya se conectó alguna vez en esta sesión) y Rose/Galaxy.
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/sticker-sounds/available-gifts`)
      .then((r) => r.json())
      .then((list) => Array.isArray(list) && setCatalog(list))
      .catch(() => {});
    fetch(`${BACKEND_URL}/api/alert-media`)
      .then((r) => r.json())
      .then((all) => {
        const list = [];
        for (const [key, cfg] of Object.entries(all || {})) {
          if (!key.startsWith("gift:")) continue;
          const rest = key.slice(5);
          list.push({ id: /^\d+$/.test(rest) ? rest : null, name: cfg?.giftName || rest, alerta: true });
        }
        setAlertGifts(list);
      })
      .catch(() => {});
  }, []);

  const gifts = useMemo(() => {
    const byName = new Map();
    const add = (g) => {
      const key = String(g.name).toLowerCase();
      const prev = byName.get(key) || {};
      byName.set(key, {
        id: g.id ?? prev.id ?? null,
        name: g.name,
        diamonds: g.diamonds ?? g.diamondCount ?? prev.diamonds ?? null,
        alerta: g.alerta || prev.alerta || false,
      });
    };
    DEFAULT_GIFTS.forEach(add);
    catalog.forEach(add);
    alertGifts.forEach(add);
    return [...byName.values()]
      .filter((g) => g.id)
      .sort((a, b) => (b.alerta - a.alerta) || ((a.diamonds ?? 0) - (b.diamonds ?? 0)));
  }, [catalog, alertGifts]);

  const send = useCallback(
    (kind) => {
      if (enVivo && !window.confirm("Estás en vivo: tu público verá estas alertas de prueba. ¿Seguir?")) return;
      const gift = gifts.find((g) => String(g.id) === String(giftId)) || DEFAULT_GIFTS[0];
      const payload = { kind };
      if (kind === "gift" || kind === "combo") {
        payload.giftId = gift.id;
        payload.giftName = gift.name;
        payload.diamonds = gift.diamonds ?? 1;
      }
      if (kind === "chat" && comment.trim()) payload.comment = comment.trim();
      // Si falla, el servidor manda el motivo como aviso en pantalla.
      socket.emit("simulate", payload, (res) => {
        if (res?.ok && res.message) avisar(res.message, "info", "simulador");
      });
    },
    [enVivo, gifts, giftId, comment]
  );

  const stop = useCallback(() => {
    socket.emit("stopSimulation", (res) => {
      if (res?.ok) avisar("Simulación detenida.", "info", "simulador");
    });
  }, []);

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">🧪 Simulador</div>
            <div className="panel-subtitle">
              Prueba tus alertas, sonidos y voz sin estar en vivo. Lo simulado no
              cuenta en las estadísticas, las metas ni el registro de tus LIVE.
            </div>
          </div>
        </div>

        {enVivo && (
          <div className="sim-warning">
            ⚠️ Estás en vivo: tu público verá las alertas de prueba.
          </div>
        )}

        <div className="sim-row">
          <label className="form-label" htmlFor="sim-gift">Regalo para probar</label>
          <select
            id="sim-gift"
            className="form-input"
            value={giftId}
            onChange={(e) => setGiftId(e.target.value)}
          >
            {gifts.map((g) => (
              <option key={g.id} value={g.id}>
                {g.alerta ? "⭐ " : ""}
                {g.name}
                {g.diamonds != null ? ` · ${g.diamonds} 💎` : ""}
              </option>
            ))}
          </select>
          <span className="sim-hint">⭐ = tiene su propia alerta</span>
        </div>

        <div className="sim-row">
          <label className="form-label" htmlFor="sim-comment">Comentario para la voz (opcional)</label>
          <input
            id="sim-comment"
            className="form-input"
            maxLength={200}
            placeholder="Hola, este es un comentario de prueba."
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>

        <div className="sim-grid">
          {BUTTONS.map((b) => (
            <button key={b.kind} className="btn sim-btn" onClick={() => send(b.kind)}>
              <span className="sim-btn-icon">{b.icon}</span>
              {b.label}
            </button>
          ))}
        </div>

        <div className="sim-full">
          <button className="btn btn-primary" onClick={() => send("full")} disabled={sim.running && sim.kind === "full"}>
            🎬 Directo completo (1 minuto)
          </button>
          {sim.running && (
            <button className="btn btn-danger" onClick={stop}>
              ⏹ Detener
            </button>
          )}
        </div>

        {sim.running && (
          <div className="sim-progress">
            {KIND_NAMES[sim.kind] || "Simulación"} en marcha
            {sim.total > 0 ? ` · paso ${sim.done} de ${sim.total}` : ""}
          </div>
        )}
      </div>
    </div>
  );
}
