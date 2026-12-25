// components/BotonesPanel.jsx
//
// Botones para el celular / Stream Deck: direcciones con clave para callar la
// voz, saltar o pausar alertas, tocar un sonido y marcar un momento.
// La clave se ve tapada (por si el panel sale en pantalla); «Copiar» copia la
// dirección completa.
import React, { useCallback, useEffect, useState } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";

const tapar = (url, clave, mostrar) => (mostrar || !clave ? url : url.replace(encodeURIComponent(clave), "••••••••"));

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
  avisar("Dirección copiada. Pégala en el botón del Stream Deck.", "ok");
}

export default function BotonesPanel() {
  const [info, setInfo] = useState(null);
  const [mostrar, setMostrar] = useState(false);
  const [pausadas, setPausadas] = useState(false);

  const cargar = useCallback(() => {
    socket.emit("verBotones", (res) => {
      if (res?.ok) {
        setInfo(res);
        setPausadas(!!res.pausadas);
      }
    });
  }, []);

  useEffect(() => {
    cargar();
    const onControl = (c) => typeof c?.pausadas === "boolean" && setPausadas(c.pausadas);
    socket.on("alertControl", onControl);
    socket.on("connect", cargar);
    return () => {
      socket.off("alertControl", onControl);
      socket.off("connect", cargar);
    };
  }, [cargar]);

  const probar = useCallback(async (url) => {
    try {
      const res = await fetch(url);
      avisar(await res.text(), res.ok ? "info" : "error");
    } catch {
      avisar("StreamSync no responde.", "error");
    }
  }, []);

  const cambiarClave = useCallback(() => {
    if (!window.confirm("Las direcciones de ahora dejarán de servir y tendrás que copiarlas otra vez en el Stream Deck. ¿Cambiar la clave?")) return;
    socket.emit("cambiarClaveBotones", (res) => {
      if (res?.ok) {
        setInfo(res);
        avisar("Clave cambiada. Copia otra vez las direcciones.", "ok");
      }
    });
  }, []);

  if (!info) {
    return (
      <div className="page-enter">
        <div className="panel">
          <div className="empty-state-text">Cargando…</div>
        </div>
      </div>
    );
  }

  const fila = (id, nombre, ayuda, url, extra) => (
    <div key={id} className="boton-fila">
      <div className="boton-info">
        <div className="boton-nombre">{nombre}</div>
        {ayuda && <div className="boton-ayuda">{ayuda}</div>}
        <code className="boton-url">{tapar(url, info.clave, mostrar)}</code>
      </div>
      <div className="boton-acciones">
        <button className="btn" onClick={() => copiar(url)}>📋 Copiar</button>
        <button className="btn" onClick={() => probar(url)}>{extra || "▶ Probar"}</button>
      </div>
    </div>
  );

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">📱 Botones para el celular / Stream Deck</div>
            <div className="panel-subtitle">
              Cada dirección hace una cosa al abrirla. Pégalas en botones del Stream Deck
              (también sirven en la app Stream Deck Mobile del celular).
            </div>
          </div>
        </div>

        <div className={`boton-estado ${pausadas ? "pausa" : ""}`}>
          {pausadas ? "⏸ Alertas en pausa: las que lleguen esperan." : "▶ Alertas activas."}
        </div>

        {info.acciones
          .filter((a) => a.url)
          .map((a) => fila(a.id, a.nombre, a.ayuda, a.url, a.id === "momento" ? "▶ Probar (anota uno)" : null))}

        <div className="panel-title boton-subtitulo">🔊 Tocar un sonido</div>
        {info.sonidos.length === 0 ? (
          <div className="boton-ayuda">Aún no tienes sonidos. Ponlos en «🔊 Sonidos de stickers».</div>
        ) : (
          info.sonidos.map((s) => fila(`sonido-${s.key}`, s.etiqueta, null, s.url))
        )}

        <div className="boton-pie">
          <button className="btn" onClick={() => setMostrar((v) => !v)}>
            {mostrar ? "🙈 Tapar la clave" : "👁 Mostrar la clave"}
          </button>
          <button className="btn btn-danger" onClick={cambiarClave}>🔄 Cambiar la clave</button>
        </div>
      </div>

      <div className="panel info-panel">
        <div className="panel-title">ℹ️ Cómo usarlos en el Stream Deck</div>
        <ol className="info-list">
          <li>Arrastra la acción «Sitio web» (Website) a un botón.</li>
          <li>Pega la dirección que copiaste aquí.</li>
          <li>Marca la opción de abrirla en segundo plano (GET), para que no se abra el navegador.</li>
          <li>Solo funcionan en este computador: el navegador del celular no llega a ellas, pero la app Stream Deck Mobile sí (la orden sale del PC).</li>
          <li>No compartas estas direcciones: llevan tu clave. Si se te escapó, toca «Cambiar la clave».</li>
        </ol>
      </div>
    </div>
  );
}
