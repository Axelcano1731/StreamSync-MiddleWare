// components/MejoresMomentos.jsx
//
// Lista de los mejores momentos de un LIVE (picos de comentarios, likes o
// entradas, y los que marcaste con el celular) con el archivo y el minuto
// exacto de tu grabación.
import React from "react";
import { avisar } from "../services/avisos";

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
  avisar("Lista copiada. Pégala donde quieras.", "ok", "momentos-copiar");
}

const pad = (n) => String(n).padStart(2, "0");
const hora = (ms) => {
  if (ms == null) return "";
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

export default function MejoresMomentos({ datos, pedir, alCambiarCarpeta, accionExtra }) {
  if (!datos) return <div className="sim-hint">Buscando los mejores momentos…</div>;
  const { momentos, grabaciones } = datos;

  const elegirCarpeta = async () => {
    let carpeta = null;
    if (window.streamsync?.elegirCarpeta) {
      carpeta = await window.streamsync.elegirCarpeta("Elige la carpeta donde Streamlabs guarda tus grabaciones").catch(() => null);
    } else {
      carpeta = window.prompt("Escribe la carpeta de tus grabaciones (por ejemplo C:\\Users\\tu-usuario\\Videos):", grabaciones.carpeta || "");
    }
    if (!carpeta) return;
    const res = await pedir("updateCarpetaGrabaciones", { carpeta });
    if (!res?.ok) avisar(res?.error || "No se pudo cambiar la carpeta.", "error", "momentos-carpeta");
    else alCambiarCarpeta();
  };

  const usarStreamlabs = async () => {
    const res = await pedir("updateCarpetaGrabaciones", { carpeta: "" });
    if (!res?.ok) avisar(res?.error || "No se pudo cambiar la carpeta.", "error", "momentos-carpeta");
    else alCambiarCarpeta();
  };

  const guardar = async () => {
    const res = await pedir("exportarMomentos", datos.id);
    if (res?.ok) avisar(`Lista guardada: ${res.archivo}`, "ok", "momentos-excel");
    else avisar(res?.error || "No se pudo guardar la lista.", "error", "momentos-excel");
  };

  const texto = () =>
    momentos
      .map((m) => `${hora(m.hora)} (minuto ${m.minuto} del LIVE) · ${m.quepaso} · ${m.grabacion ? `${m.grabacion.archivo} en ${m.grabacion.texto}` : "sin grabación"}`)
      .join("\n");

  return (
    <div className="momentos">
      <div className="momentos-carpeta">
        <span>
          Grabaciones: <code>{grabaciones.carpeta || "sin carpeta"}</code>
          {grabaciones.origen === "streamlabs" && " (la de Streamlabs)"}
        </span>
        <button className="btn btn-chico" onClick={elegirCarpeta}>Cambiar carpeta</button>
        {grabaciones.origen === "elegida" && (
          <button className="btn btn-chico" onClick={usarStreamlabs}>Usar la de Streamlabs</button>
        )}
      </div>
      {grabaciones.aviso && <div className="momentos-aviso">⚠️ {grabaciones.aviso}</div>}

      {momentos.length === 0 ? (
        <div className="sim-hint">En este LIVE no hubo minutos muy por encima de lo normal ni momentos marcados.</div>
      ) : (
        <ol className="momentos-lista">
          {momentos.map((m) => (
            <li key={`${m.tipo}-${m.hora}-${m.minuto}`} className="momento">
              <span className="momento-icono" aria-hidden="true">{m.tipo === "marcado" ? "📍" : "🔥"}</span>
              <div className="momento-texto">
                <div className="momento-titulo">
                  {m.tipo === "marcado" ? "Lo marcaste" : "Pico"} · minuto {m.minuto} del LIVE
                  {m.tipo === "pico" && m.hastaMin > m.desdeMin && ` (hasta el ${m.hastaMin})`} · {hora(m.hora)}
                </div>
                <div className="momento-que">{m.quepaso}</div>
                <div className="momento-grab">
                  {m.grabacion ? (
                    <>
                      🎞️ <strong>{m.grabacion.texto}</strong> en {m.grabacion.archivo}
                    </>
                  ) : (
                    <span className="momento-sin">{m.sinGrabacion || "Sin grabación"}</span>
                  )}
                </div>
              </div>
              {accionExtra && <div className="momento-accion">{accionExtra(m)}</div>}
            </li>
          ))}
        </ol>
      )}
      {momentos.length > 0 && (
        <div className="lives-acciones">
          <button className="btn" onClick={guardar}>📄 Guardar lista para Excel</button>
          <button className="btn" onClick={() => copiar(texto())}>📋 Copiar lista</button>
        </div>
      )}
      <div className="sim-hint">
        Un pico es un minuto con al menos 2,5 veces lo normal de ese mismo LIVE. Lo que pasa en pantalla suele ir unos segundos antes de que el
        chat reaccione.
      </div>
    </div>
  );
}
