// components/StickerSoundsPanel.jsx
import React, { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useStickerSounds } from "../context/stickerSoundsStore";
// Misma dirección y puerto que el resto de paneles (antes estaba fija en
// http://localhost:3000).
import { mediaSrc, BACKEND_URL } from "../services/backend";
import socket from "../services/socketService";

const fecha = (ms) =>
  ms ? new Date(ms).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" }) : "";

export default function StickerSoundsPanel() {
  // Estado compartido (vive en el provider, persiste entre pestañas y reproduce
  // los sonidos aunque este panel esté cerrado).
  const {
    chatStickers,
    recentGifts,
    lastTriggered,
    antiSpam,
    setAntiSpam,
    cooldownSec,
    setCooldownSec,
    minGapSec,
    setMinGapSec,
  } = useStickerSounds();

  // Estado local solo de configuración / UI de este panel.
  const [mappings, setMappings] = useState({});
  const [mode, setMode] = useState("emotes"); // "emotes" | "gifts"
  const [availableGifts, setAvailableGifts] = useState([]);
  const [selected, setSelected] = useState(null); // { key, label, image, type }
  const [search, setSearch] = useState("");
  const [audioFile, setAudioFile] = useState(null);
  const [volume, setVolume] = useState(0.8);
  const [saving, setSaving] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);

  // Biblioteca: todos los stickers que han llegado a tus LIVE (guardados en el
  // equipo), para ponerles sonido aunque no estés en vivo.
  const [library, setLibrary] = useState([]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  // Los que eran «nuevos» al abrir esta página (se siguen marcando mientras
  // está abierta, aunque el servidor ya los cuente como vistos).
  const [nuevosAqui, setNuevosAqui] = useState(() => new Set());
  const [soloSinSonido, setSoloSinSonido] = useState(false);

  const loadLibrary = useCallback(async () => {
    try {
      const res = await fetch(`${BACKEND_URL}/api/sticker-sounds/library`);
      const data = await res.json();
      const list = Array.isArray(data?.stickers) ? data.stickers : [];
      setLibrary(list);
      setLibraryLoaded(true);
      const nuevos = list.filter((s) => s.nuevo && !s.hasSound).map((s) => s.key);
      if (nuevos.length) {
        setNuevosAqui((prev) => new Set([...prev, ...nuevos]));
        // Ya los viste: la pastilla del menú se apaga.
        fetch(`${BACKEND_URL}/api/sticker-sounds/library/seen`, { method: "POST" }).catch(() => {});
      }
    } catch {
      setLibraryLoaded(true);
    }
  }, []);

  // Al abrir la página y cada vez que llega un sticker nuevo (o se guarda su
  // imagen). Se espera un momento para no pedir la lista en cada evento.
  useEffect(() => {
    loadLibrary();
    let timer = null;
    const onChange = () => {
      clearTimeout(timer);
      timer = setTimeout(loadLibrary, 1500);
    };
    socket.on("stickerLibrary", onChange);
    return () => {
      clearTimeout(timer);
      socket.off("stickerLibrary", onChange);
    };
  }, [loadLibrary]);

  // Fetch configured mappings + gift catalog on mount
  useEffect(() => {
    fetch(`${BACKEND_URL}/api/sticker-sounds`)
      .then((r) => r.json())
      .then((data) => setMappings(data || {}))
      .catch(() => {});

    fetch(`${BACKEND_URL}/api/sticker-sounds/available-gifts`)
      .then((r) => r.json())
      .then((data) => Array.isArray(data) && setAvailableGifts(data))
      .catch(() => {});
  }, []);

  // Gift gallery (catalog + live flag), filtered by search
  const galleryGifts = useMemo(() => {
    const byName = new Map();
    for (const g of availableGifts) byName.set(g.name, { ...g, recent: false });
    recentGifts.forEach(({ name, image }, idx) => {
      const ex = byName.get(name);
      if (ex) byName.set(name, { ...ex, recent: true, recentOrder: idx, image: ex.image || image });
      else byName.set(name, { id: name, name, image, diamondCount: null, recent: true, recentOrder: idx });
    });
    let list = Array.from(byName.values());
    const q = search.trim().toLowerCase();
    if (q) list = list.filter((g) => g.name.toLowerCase().includes(q));
    list.sort((a, b) => {
      if (a.recent && b.recent) return (a.recentOrder ?? 0) - (b.recentOrder ?? 0);
      if (a.recent) return -1;
      if (b.recent) return 1;
      return (a.diamondCount ?? 0) - (b.diamondCount ?? 0);
    });
    return list;
  }, [availableGifts, recentGifts, search]);

  const emoteList = useMemo(() => {
    const fromLibrary = library.map((s) => ({
      emoteId: s.key,
      image: s.image,
      count: s.count,
      firstSeen: s.firstSeen,
      lastSeen: s.lastSeen,
    }));
    const known = new Set(fromLibrary.map((s) => s.emoteId));
    const recientes = chatStickers
      .filter((s) => !known.has(s.emoteId))
      .map((s) => ({ ...s, firstSeen: Date.now(), lastSeen: Date.now() }));
    let list = [...recientes, ...fromLibrary];
    if (soloSinSonido) list = list.filter((s) => !mappings[s.emoteId]);
    return list;
  }, [library, chatStickers, soloSinSonido, mappings]);

  const selectGift = useCallback((gift) => {
    setSelected({ key: gift.name, label: gift.name, image: gift.image || null, type: "gift" });
  }, []);

  const selectEmote = useCallback((sticker) => {
    setSelected({
      key: sticker.emoteId,
      label: sticker.firstSeen ? `Sticker de chat · visto el ${fecha(sticker.firstSeen)}` : "Sticker de chat",
      image: sticker.image || null,
      type: "emote",
    });
  }, []);

  const handleFileChange = useCallback((e) => {
    const file = e.target.files?.[0];
    if (file) setAudioFile(file);
  }, []);

  const handleDrop = useCallback((e) => {
    e.preventDefault();
    setDragOver(false);
    const file = Array.from(e.dataTransfer.files || []).find((f) =>
      f.type.startsWith("audio/")
    );
    if (file) setAudioFile(file);
  }, []);

  const clearAudio = useCallback((e) => {
    e?.stopPropagation();
    setAudioFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const previewAudio = useCallback((e) => {
    e?.stopPropagation();
    if (!audioFile) return;
    const url = URL.createObjectURL(audioFile);
    const audio = new Audio(url);
    audio.volume = volume;
    audio.play().catch(() => {});
    audio.onended = () => URL.revokeObjectURL(url);
  }, [audioFile, volume]);

  const handleAdd = useCallback(async () => {
    const key = selected?.key?.toString().trim();
    if (!key || !audioFile) return;
    setSaving(true);
    try {
      const soundData = await readFileAsDataUrl(audioFile);
      const res = await fetch(`${BACKEND_URL}/api/sticker-sounds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          giftName: key,
          fileName: audioFile.name,
          soundData,
          volume,
          giftImage: selected?.image || null,
          label: selected?.label || null,
          type: selected?.type || "gift",
        }),
      });
      if (res.ok) {
        setMappings(await res.json());
        setSelected(null);
        setAudioFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    } catch (err) {
      console.error("Error guardando sticker sound:", err);
    } finally {
      setSaving(false);
    }
  }, [selected, audioFile, volume]);

  const handleDelete = useCallback(async (key) => {
    try {
      const res = await fetch(
        `${BACKEND_URL}/api/sticker-sounds/${encodeURIComponent(key)}`,
        { method: "DELETE" }
      );
      if (res.ok) setMappings(await res.json());
    } catch (err) {
      console.error("Error eliminando sticker sound:", err);
    }
  }, []);

  // Actualización en local (instantánea) de un campo de un sticker.
  const patchLocal = useCallback((key, partial) => {
    setMappings((prev) => ({ ...prev, [key]: { ...prev[key], ...partial } }));
  }, []);

  // Persiste cambios parciales (volumen, enabled, cooldown) sin reenviar el audio.
  const patchSound = useCallback(async (key, partial) => {
    patchLocal(key, partial); // optimista
    try {
      const res = await fetch(
        `${BACKEND_URL}/api/sticker-sounds/${encodeURIComponent(key)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(partial),
        }
      );
      if (res.ok) setMappings(await res.json());
    } catch (err) {
      console.error("Error actualizando sticker sound:", err);
    }
  }, [patchLocal]);

  const handlePreview = useCallback((config) => {
    if (!config?.soundData) return;
    const audio = new Audio(mediaSrc(config.soundData));
    audio.volume = typeof config.volume === "number" ? config.volume : 0.8;
    audio.play().catch(() => {});
  }, []);

  const entries = Object.entries(mappings);

  return (
    <div className="sticker-sounds-layout page-enter">
      {/* ── Left: Visual sticker gallery ── */}
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">
              {mode === "emotes" ? "🎟️ Tus Stickers de Chat" : "🎁 Regalos"}
            </div>
            <div className="panel-subtitle">
              {mode === "emotes"
                ? "Todos los stickers que han llegado a tus LIVE · click para asignar sonido"
                : "Catálogo de regalos del Live · click para asignar sonido"}
            </div>
          </div>
        </div>

        <div className="sticker-tabs">
          <button
            className={`sticker-tab ${mode === "emotes" ? "active" : ""}`}
            onClick={() => setMode("emotes")}
          >
            🎟️ Stickers de Chat
          </button>
          <button
            className={`sticker-tab ${mode === "gifts" ? "active" : ""}`}
            onClick={() => setMode("gifts")}
          >
            🎁 Regalos
          </button>
        </div>

        {mode === "gifts" && (
          <input
            type="text"
            className="form-input sticker-search"
            placeholder="🔍 Buscar regalo por nombre..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        )}

        {mode === "emotes" && (library.length > 0 || chatStickers.length > 0) && (
          <label className="sticker-filter">
            <input
              type="checkbox"
              checked={soloSinSonido}
              onChange={(e) => setSoloSinSonido(e.target.checked)}
            />
            Ver solo los que no tienen sonido
          </label>
        )}

        {mode === "emotes" ? (
          emoteList.length > 0 ? (
            <div className="sticker-gallery">
              {emoteList.map((s) => {
                const hasSound = !!mappings[s.emoteId];
                const isSel = selected?.key === s.emoteId;
                const esNuevo = !hasSound && nuevosAqui.has(s.emoteId);
                return (
                  <button
                    key={s.emoteId}
                    className={`sticker-card ${isSel ? "selected" : ""} ${hasSound ? "has-sound" : ""}`}
                    onClick={() => selectEmote(s)}
                    title={`Enviado ${s.count || 1} ${s.count === 1 ? "vez" : "veces"}${s.lastSeen ? ` · última vez: ${fecha(s.lastSeen)}` : ""}. Click para asignar un sonido`}
                  >
                    {esNuevo && <span className="sticker-card-new">NUEVO</span>}
                    {hasSound && <span className="sticker-card-badge">🔊</span>}
                    <StickerThumb image={s.image} name="sticker" large />
                    {s.count > 1 && <span className="sticker-card-cost">×{s.count}</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon">🎟️</div>
              <div className="empty-state-text">
                {soloSinSonido && library.length > 0 ? (
                  <>Todos tus stickers ya tienen sonido. 🎉</>
                ) : !libraryLoaded ? (
                  <>Cargando tus stickers…</>
                ) : (
                  <>
                    Aún no hay stickers guardados.
                    <br />
                    Cuando alguien envíe un sticker en tu LIVE, queda guardado
                    aquí (también después del LIVE) para que le pongas sonido
                    cuando quieras.
                  </>
                )}
              </div>
            </div>
          )
        ) : galleryGifts.length > 0 ? (
          <div className="sticker-gallery">
            {galleryGifts.map((gift) => {
              const hasSound = !!mappings[gift.name];
              const isSel = selected?.key === gift.name;
              return (
                <button
                  key={gift.id || gift.name}
                  className={`sticker-card ${isSel ? "selected" : ""} ${hasSound ? "has-sound" : ""}`}
                  onClick={() => selectGift(gift)}
                  title={gift.name}
                >
                  {gift.recent && <span className="sticker-card-live">EN VIVO</span>}
                  {hasSound && <span className="sticker-card-badge">🔊</span>}
                  <StickerThumb image={gift.image} name={gift.name} />
                  <span className="sticker-card-name">{gift.name}</span>
                  {gift.diamondCount != null && (
                    <span className="sticker-card-cost">💎 {gift.diamondCount}</span>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="empty-state">
            <div className="empty-state-icon">🎁</div>
            <div className="empty-state-text">
              Conéctate a tu TikTok Live para cargar los regalos disponibles.
            </div>
          </div>
        )}
      </div>

      {/* ── Right: Selected + add form + configured list ── */}
      <div className="side-panel">
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">➕ Asignar Sonido</div>
          </div>

          {selected ? (
            <div className="selected-sticker">
              <StickerThumb image={selected.image} name={selected.label} large />
              <div className="selected-sticker-info">
                <span className="selected-sticker-label">
                  {selected.type === "emote" ? "Sticker de chat" : "Regalo seleccionado"}
                </span>
                <span className="selected-sticker-name">{selected.label}</span>
              </div>
              <button className="btn-icon" onClick={() => setSelected(null)} title="Quitar selección">
                ✕
              </button>
            </div>
          ) : (
            <div className="selected-placeholder">
              👈 Selecciona un sticker de la galería para asignarle un sonido
            </div>
          )}

          <div className="form-group">
            <label className="form-label">Archivo de audio</label>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              hidden
              onChange={handleFileChange}
            />
            <div
              className={`audio-dropzone ${dragOver ? "dragover" : ""} ${audioFile ? "has-file" : ""}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={handleDrop}
            >
              {audioFile ? (
                <div className="audio-file-row">
                  <span className="audio-file-icon">🎵</span>
                  <span className="audio-file-name">{audioFile.name}</span>
                  <button className="audio-mini-btn" onClick={previewAudio} title="Escuchar">
                    ▶
                  </button>
                  <button className="audio-mini-btn" onClick={clearAudio} title="Quitar">
                    ✕
                  </button>
                </div>
              ) : (
                <div className="audio-empty">
                  <span className="audio-empty-icon">⬆️</span>
                  <span className="audio-empty-text">
                    Arrastra un audio o haz click para elegir
                  </span>
                  <span className="audio-empty-hint">MP3 · WAV · OGG</span>
                </div>
              )}
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Volumen: {Math.round(volume * 100)}%</label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={volume}
              onChange={(e) => setVolume(parseFloat(e.target.value))}
              className="volume-slider"
            />
          </div>

          <button
            className="btn btn-primary"
            onClick={handleAdd}
            disabled={saving || !selected?.key || !audioFile}
          >
            {saving ? "Guardando..." : "💾 Guardar Sonido"}
          </button>
        </div>

        {/* Anti-spam control */}
        <div className="panel antispam-panel">
          <div className="antispam-head">
            <div className="antispam-title">
              <span>🛡️ Anti-spam</span>
              <span className="antispam-sub">
                Cooldown por sticker para que no suene en ráfaga
              </span>
            </div>
            <button
              className={`toggle-switch ${antiSpam ? "on" : ""}`}
              onClick={() => setAntiSpam((v) => !v)}
              role="switch"
              aria-checked={antiSpam}
              title={antiSpam ? "Anti-spam activo" : "Anti-spam desactivado"}
            >
              <span className="toggle-knob" />
            </button>
          </div>

          {/* Anti-ráfaga global: siempre activo (se puede poner en 0 para desactivar). */}
          <div className="antispam-body">
            <label className="form-label">
              ⏳ Tiempo mínimo entre sonidos (cualquiera): {minGapSec}s
            </label>
            <input
              type="range"
              min="0"
              max="5"
              step="0.5"
              value={minGapSec}
              onChange={(e) => setMinGapSec(parseFloat(e.target.value))}
              className="volume-slider"
            />
            <span style={{ fontSize: "0.72em", color: "var(--text-muted)" }}>
              Evita que un mensaje con muchos stickers suene todo de golpe. 0 = sin límite.
            </span>
          </div>

          {antiSpam && (
            <div className="antispam-body">
              <label className="form-label">
                Espera entre sonidos del mismo sticker (global): {cooldownSec}s
              </label>
              <input
                type="range"
                min="1"
                max="30"
                step="1"
                value={cooldownSec}
                onChange={(e) => setCooldownSec(parseInt(e.target.value, 10))}
                className="volume-slider"
              />
              <span style={{ fontSize: "0.72em", color: "var(--text-muted)" }}>
                Cada sticker puede tener su propio cooldown en la lista de "Configurados".
              </span>
            </div>
          )}
        </div>

        {/* Configured mappings */}
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">🔊 Configurados</div>
            <div className="panel-subtitle">
              {entries.length} sticker{entries.length !== 1 ? "s" : ""} con sonido
            </div>
          </div>

          {entries.length > 0 ? (
            <div className="sticker-list">
              {entries.map(([key, cfg]) => {
                const enabled = cfg.enabled !== false;
                return (
                <div
                  key={key}
                  className={`sticker-item ${lastTriggered === key ? "sticker-triggered" : ""}`}
                  style={{ opacity: enabled ? 1 : 0.55, alignItems: "flex-start" }}
                >
                  <StickerThumb image={cfg.giftImage} name={cfg.label || key} />
                  <div className="sticker-info" style={{ flex: 1 }}>
                    <span className="sticker-name">
                      {cfg.type === "emote" ? "🎟️ " : "🎁 "}
                      {cfg.label || key}
                    </span>
                    <span className="sticker-file">{cfg.fileName || "audio"}</span>

                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        gap: 10,
                        marginTop: 6,
                      }}
                    >
                      {/* Activar / silenciar */}
                      <button
                        onClick={() => patchSound(key, { enabled: !enabled })}
                        title={enabled ? "Activado (click para silenciar)" : "Silenciado (click para activar)"}
                        style={{
                          cursor: "pointer",
                          fontSize: "0.72em",
                          fontWeight: 700,
                          padding: "3px 9px",
                          borderRadius: 999,
                          border: "1px solid var(--border-subtle)",
                          background: enabled ? "rgba(22,214,128,.18)" : "rgba(240,68,56,.16)",
                          color: enabled ? "#16d680" : "#ff7a6b",
                        }}
                      >
                        {enabled ? "🔊 Activo" : "🔇 Apagado"}
                      </button>

                      {/* Volumen */}
                      <div style={{ display: "flex", alignItems: "center", gap: 5 }} title="Volumen">
                        <span style={{ fontSize: "0.72em" }}>🔊</span>
                        <input
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={cfg.volume ?? 0.8}
                          onChange={(e) => patchLocal(key, { volume: parseFloat(e.target.value) })}
                          onPointerUp={(e) => patchSound(key, { volume: parseFloat(e.target.value) })}
                          onKeyUp={(e) => patchSound(key, { volume: parseFloat(e.target.value) })}
                          style={{ width: 90 }}
                        />
                        <span style={{ fontSize: "0.7em", color: "var(--text-muted)", width: 34 }}>
                          {Math.round((cfg.volume ?? 0.8) * 100)}%
                        </span>
                      </div>

                      {/* Cooldown propio */}
                      <div
                        style={{ display: "flex", alignItems: "center", gap: 4 }}
                        title="Cooldown propio en segundos. Vacío = usa el cooldown global."
                      >
                        <span style={{ fontSize: "0.72em" }}>⏱</span>
                        <input
                          type="number"
                          min="0"
                          step="0.5"
                          placeholder="auto"
                          value={cfg.cooldownSec ?? ""}
                          onChange={(e) =>
                            patchSound(key, {
                              cooldownSec: e.target.value === "" ? null : Number(e.target.value),
                            })
                          }
                          className="input-field"
                          style={{ width: 60, padding: "2px 6px", fontSize: "0.78em" }}
                        />
                        <span style={{ fontSize: "0.7em", color: "var(--text-muted)" }}>s</span>
                      </div>
                    </div>
                  </div>
                  <div className="sticker-actions">
                    <button className="btn-icon" onClick={() => handlePreview(cfg)} title="Previsualizar">
                      ▶
                    </button>
                    <button className="btn-icon btn-danger" onClick={() => handleDelete(key)} title="Eliminar">
                      ✕
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          ) : (
            <div className="empty-state">
              <div className="empty-state-icon">🔇</div>
              <div className="empty-state-text">Aún no has configurado sonidos</div>
            </div>
          )}
        </div>

        {/* How to use */}
        <div className="panel info-panel">
          <div className="panel-title">ℹ️ Cómo usar</div>
          <ol className="info-list">
            <li>Conecta tu LIVE de TikTok</li>
            <li>Cada sticker que envíen en el chat queda guardado en "Tus Stickers de Chat", también cuando no estás en vivo</li>
            <li>Haz click en el sticker y elige un audio (MP3, WAV, OGG...)</li>
            <li>El sonido sonará solo cada vez que envíen ese sticker</li>
          </ol>
        </div>
      </div>
    </div>
  );
}

// Sticker thumbnail with graceful fallback to an emoji when the image fails.
function StickerThumb({ image: rawImage, name, large }) {
  const [failed, setFailed] = useState(false);
  // Las imágenes guardadas en el equipo llegan como "/media/...".
  const image = mediaSrc(rawImage);
  const cls = large ? "sticker-thumb sticker-thumb-lg" : "sticker-thumb";
  if (!image || failed) {
    return <span className={`${cls} sticker-thumb-fallback`} aria-label={name}>🎟️</span>;
  }
  return <img className={cls} src={image} alt={name} loading="lazy" onError={() => setFailed(true)} />;
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
