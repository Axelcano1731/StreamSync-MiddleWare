// components/PrepararPanel.jsx
//
// «Preparar directo»: la primera pantalla. En verde o rojo lo que hace falta
// para salir en vivo (TikTok, tu página de alertas en Streamlabs, sonidos,
// voz y guardado), qué hacer si algo está en rojo, y un botón que abre
// Voicemeeter, Streamlabs y los programas que elijas.
import React, { useCallback, useEffect, useRef, useState } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";
import { mediaSrc } from "../services/backend";

const CADA_MS = 5000;
const IR = {
  conectar: { pagina: "dashboard", texto: "Ir a Conectar" },
  misAlertas: { pagina: "misAlertas", texto: "Ir a Mis alertas" },
  stickers: { pagina: "stickers", texto: "Ir a Sonidos de stickers" },
};
const LUZ = { ok: "🟢", espera: "🟡", mal: "🔴" };

async function copiar(texto) {
  try {
    await navigator.clipboard.writeText(texto);
  } catch {
    const area = document.createElement("textarea");
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  avisar("Dirección copiada.", "ok");
}

// Salida de audio de Windows (los sonidos y la voz salen del panel).
function useSalidaDeAudio() {
  const [salida, setSalida] = useState({ cuantas: null, nombre: null });
  useEffect(() => {
    const md = navigator.mediaDevices;
    if (!md?.enumerateDevices) return undefined;
    const leer = () =>
      md
        .enumerateDevices()
        .then((list) => {
          const outs = list.filter((d) => d.kind === "audiooutput");
          const def = outs.find((d) => d.deviceId === "default") || outs[0];
          const nombre = def?.label ? def.label.replace(/^(Predeterminado|Default)\s*-\s*/i, "") : null;
          setSalida({ cuantas: outs.length, nombre });
        })
        .catch(() => {});
    leer();
    md.addEventListener?.("devicechange", leer);
    return () => md.removeEventListener?.("devicechange", leer);
  }, []);
  return salida;
}

function revisarVoz({ enabled, salud, selectedVoice }) {
  const nombre = selectedVoice?.name || "Dalia";
  if (!enabled) {
    return { estado: "mal", titulo: "La voz está apagada", queHacer: "Enciéndela si quieres que lea el chat.", boton: "encender" };
  }
  if (salud?.estado === "mal") {
    return {
      estado: "mal",
      titulo: "La voz falló hace un momento",
      detalle: salud.mensaje,
      queHacer: "Revisa tu internet y toca «Probar voz».",
      boton: "probar",
    };
  }
  if (salud?.estado === "ok") return { estado: "ok", titulo: `La voz lee el chat (${nombre})`, boton: "probar" };
  return {
    estado: "espera",
    titulo: `Voz encendida (${nombre}), sin probar todavía`,
    queHacer: "Toca «Probar voz» para oírla.",
    boton: "probar",
  };
}

function revisarSonidos(base, salida, voicemeeter) {
  if (!base) return null;
  if (salida.cuantas === 0) {
    return {
      ...base,
      estado: "mal",
      titulo: "Windows no tiene salida de audio",
      queHacer: "Conecta tus audífonos o bocinas, o abre Voicemeeter, y revisa el sonido de Windows.",
    };
  }
  if (salida.nombre && /voicemeeter/i.test(salida.nombre) && voicemeeter && voicemeeter.abierto === false) {
    return {
      ...base,
      estado: "mal",
      titulo: "Los sonidos salen por Voicemeeter, pero está cerrado",
      queHacer: "Toca «Abrir mis programas» (abajo).",
    };
  }
  const extra = salida.nombre ? `Salen por: ${salida.nombre}.` : null;
  return { ...base, detalle: [base.detalle, extra].filter(Boolean).join(" ") || null };
}

function Fila({ nombre, check, children, onIr }) {
  if (!check) return null;
  const ir = check.ir && IR[check.ir];
  return (
    <div className={`prep-fila prep-${check.estado}`}>
      <div className="prep-luz" aria-hidden="true">{LUZ[check.estado] || "⚪"}</div>
      <div className="prep-texto">
        <div className="prep-nombre">{nombre}</div>
        <div className="prep-titulo">{check.titulo}</div>
        {check.detalle && <div className="prep-detalle">{check.detalle}</div>}
        {check.queHacer && check.estado !== "ok" && <div className="prep-que-hacer">👉 {check.queHacer}</div>}
      </div>
      <div className="prep-acciones">
        {children}
        {ir && check.estado !== "ok" && (
          <button className="btn" onClick={() => onIr(ir.pagina)}>
            {ir.texto}
          </button>
        )}
      </div>
    </div>
  );
}

export default function PrepararPanel({ status, voz, onNavigate }) {
  const [datos, setDatos] = useState(null);
  const [abriendo, setAbriendo] = useState(false);
  const [rutaManual, setRutaManual] = useState("");
  const salida = useSalidaDeAudio();
  const vivo = useRef(true);

  const revisar = useCallback(() => {
    socket.emit("verPreparar", (res) => {
      if (vivo.current && res?.ok) setDatos(res);
    });
  }, []);

  // Se revisa al abrir, cada 5 s mientras se ve la pantalla y cuando cambia TikTok.
  useEffect(() => {
    vivo.current = true;
    revisar();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") revisar();
    }, CADA_MS);
    socket.on("connect", revisar);
    return () => {
      vivo.current = false;
      clearInterval(t);
      socket.off("connect", revisar);
    };
  }, [revisar]);
  useEffect(() => {
    revisar();
  }, [status, revisar]);

  const abrirTodo = useCallback(() => {
    setAbriendo(true);
    socket.emit("abrirProgramas", (res) => {
      setAbriendo(false);
      if (!res?.ok) return; // el motivo llega como aviso en pantalla
      const por = (estado) => res.resultados.filter((r) => r.estado === estado).map((r) => r.nombre);
      const abiertos = por("abierto");
      const ya = por("ya-abierto");
      const partes = [];
      if (abiertos.length) partes.push(`Abriendo: ${abiertos.join(", ")}.`);
      if (ya.length) partes.push(`Ya estaban abiertos: ${ya.join(", ")}.`);
      if (!res.resultados.length) partes.push("No hay programas marcados para abrir.");
      if (partes.length) avisar(partes.join(" "), "ok", "preparar-abrir");
      setTimeout(revisar, 4000);
    });
  }, [revisar]);

  const cambiar = useCallback(
    (cambio) => {
      socket.emit("updateProgramas", cambio, (res) => {
        if (res?.ok) revisar();
      });
    },
    [revisar]
  );

  const agregar = useCallback(async () => {
    if (window.streamsync?.elegirPrograma) {
      const elegido = await window.streamsync.elegirPrograma();
      if (elegido) cambiar({ agregar: elegido });
      return;
    }
    if (rutaManual.trim()) cambiar({ agregar: { ruta: rutaManual.trim() } });
    setRutaManual("");
  }, [cambiar, rutaManual]);

  const probarSonido = useCallback((prueba) => {
    try {
      const audio = new Audio(mediaSrc(prueba.url));
      audio.volume = Math.max(0, Math.min(1, prueba.volumen ?? 0.8));
      audio.play().catch((err) => avisar(`No se pudo tocar el sonido: ${err.message}`, "error", "preparar-sonido"));
    } catch (err) {
      avisar(`No se pudo tocar el sonido: ${err.message}`, "error", "preparar-sonido");
    }
  }, []);

  if (!datos) {
    return (
      <div className="page-enter">
        <div className="panel">
          <div className="empty-state-text">Revisando…</div>
        </div>
      </div>
    );
  }

  const { checks, programas, direccion, paginas } = datos;
  const vm = programas.find((p) => p.id === "voicemeeter");
  const vozCheck = revisarVoz(voz);
  const sonidos = revisarSonidos(checks.sonidos, salida, vm);
  const todos = [
    ["TikTok", checks.tiktok],
    ["Página de alertas", checks.pagina],
    ["Sonidos", sonidos],
    ["Voz", vozCheck],
    ["Guardado", checks.guardado],
  ];
  const enRojo = todos.filter(([, c]) => c?.estado === "mal").map(([n]) => n);
  const otras = paginas.filter((p) => p.tipo === "overlay");

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">✅ Preparar directo</div>
            <div className="panel-subtitle">
              Revisa esto antes de salir en vivo. Se actualiza solo cada 5 segundos.
            </div>
          </div>
        </div>

        <div className={`prep-resumen ${enRojo.length ? "prep-resumen-mal" : "prep-resumen-ok"}`}>
          {enRojo.length
            ? `🔴 Falta arreglar: ${enRojo.join(", ")}.`
            : "🟢 Todo listo para salir en vivo."}
        </div>

        <Fila nombre="TikTok" check={checks.tiktok} onIr={onNavigate} />

        <Fila nombre="Página de alertas en Streamlabs" check={checks.pagina} onIr={onNavigate}>
          {direccion && checks.pagina.estado !== "ok" && (
            <button className="btn" onClick={() => copiar(direccion)}>📋 Copiar dirección</button>
          )}
        </Fila>
        {otras.length > 0 && (
          <div className="sim-hint prep-otras">También abiertas: {otras.map((p) => p.nombre).join(", ")}.</div>
        )}

        <Fila nombre="Sonidos" check={sonidos} onIr={onNavigate}>
          {sonidos?.prueba && (
            <button className="btn" onClick={() => probarSonido(sonidos.prueba)}>▶ Probar un sonido</button>
          )}
        </Fila>

        <Fila nombre="Voz (lee el chat)" check={vozCheck} onIr={onNavigate}>
          {vozCheck.boton === "encender" ? (
            <button className="btn btn-primary" onClick={voz.toggleEnabled}>🔊 Encender voz</button>
          ) : (
            <button className="btn" onClick={voz.probarVoz}>▶ Probar voz</button>
          )}
        </Fila>

        <Fila nombre="Guardado" check={checks.guardado} onIr={onNavigate} />
      </div>

      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">🚀 Abrir mis programas</div>
            <div className="panel-subtitle">
              Abre los marcados que estén cerrados, en este orden (Voicemeeter primero, para que Streamlabs encuentre
              su audio).
            </div>
          </div>
          <button className="btn btn-primary prep-abrir" onClick={abrirTodo} disabled={abriendo}>
            {abriendo ? "Abriendo…" : "🚀 Abrir mis programas"}
          </button>
        </div>

        {programas.length === 0 && (
          <div className="sim-hint">No encontré Voicemeeter ni Streamlabs. Agrégalos con el botón de abajo.</div>
        )}
        {programas.map((p) => (
          <div key={p.id} className="prep-programa">
            <label className="sticker-filter" style={{ margin: 0 }}>
              <input type="checkbox" checked={p.abrir} onChange={(e) => cambiar({ abrir: { [p.id]: e.target.checked } })} />
              {p.nombre}
            </label>
            <span className={`prep-chip ${!p.encontrado ? "prep-chip-mal" : p.abierto ? "prep-chip-ok" : ""}`}>
              {!p.encontrado ? "⚠️ No lo encuentro" : p.abierto ? "🟢 Abierto" : p.abierto === false ? "⚪ Cerrado" : "¿?"}
            </span>
            <code className="prep-ruta" title={p.ruta}>{p.ruta}</code>
            <button className="btn" onClick={() => cambiar({ quitar: p.id })}>Quitar</button>
          </div>
        ))}

        <div className="prep-agregar">
          {!window.streamsync?.elegirPrograma && (
            <input
              className="form-input"
              value={rutaManual}
              placeholder="C:\\...\\programa.exe"
              onChange={(e) => setRutaManual(e.target.value)}
            />
          )}
          <button className="btn" onClick={agregar}>➕ Agregar programa</button>
          <span className="sim-hint">Por ejemplo tu juego o el programa de tu cámara (.exe o acceso directo).</span>
        </div>
      </div>
    </div>
  );
}
