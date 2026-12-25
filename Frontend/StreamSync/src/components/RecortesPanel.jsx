// components/RecortesPanel.jsx
//
// «Recortes»: cortar con ffmpeg los mejores momentos de tu grabación.
// Cuántos segundos antes y después, la zona de tu cámara (taparla o cortar
// ese lado) y la fila de recortes con su avance. Todo queda en tu PC.
import React, { useEffect, useRef, useState } from "react";
import { avisar } from "../services/avisos";

async function abrirCarpeta(carpeta) {
  if (window.streamsync?.abrirCarpetaRecortes) {
    const res = await window.streamsync.abrirCarpetaRecortes(carpeta).catch(() => null);
    if (!res?.ok) avisar(res?.error || "No se pudo abrir la carpeta de recortes.", "error", "recortes-carpeta");
    return;
  }
  avisar(`Tus recortes están en: ${carpeta}`, "info", "recortes-carpeta");
}

function ZonaCamara({ ajustes, pedir, alGuardar, alCerrar }) {
  const [foto, setFoto] = useState(null);
  const [zona, setZona] = useState(ajustes.camara);
  const [modo, setModo] = useState(ajustes.modo || "tapar");
  const caja = useRef(null);
  const inicio = useRef(null);

  useEffect(() => {
    let vigente = true;
    pedir("verFotograma").then((res) => {
      if (!vigente) return;
      if (res?.ok) setFoto(res);
      else {
        avisar(res?.error || "No se pudo mostrar un cuadro de tu grabación.", "error", "recortes-foto");
        alCerrar();
      }
    });
    return () => {
      vigente = false;
    };
  }, [pedir, alCerrar]);

  const punto = (e) => {
    const r = caja.current.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(100, ((e.clientX - r.left) / r.width) * 100)),
      y: Math.max(0, Math.min(100, ((e.clientY - r.top) / r.height) * 100)),
    };
  };
  const bajar = (e) => {
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* sin captura: igual se puede marcar */
    }
    inicio.current = punto(e);
    setZona(null);
  };
  const mover = (e) => {
    if (!inicio.current) return;
    const p = punto(e);
    const a = inicio.current;
    setZona({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) });
  };
  const soltar = () => {
    inicio.current = null;
    setZona((z) => (z && z.w >= 2 && z.h >= 2 ? z : null));
  };

  const guardar = async (camara) => {
    const res = await pedir("updateAjustesRecorte", { camara, modo });
    if (!res?.ok) avisar(res?.error || "No se pudo guardar la zona.", "error", "recortes-zona");
    else {
      alGuardar();
      alCerrar();
    }
  };

  if (!foto) return <div className="sim-hint">Sacando un cuadro de tu grabación…</div>;
  return (
    <div className="zona">
      <div className="sim-hint">Arrastra sobre la imagen para marcar dónde está tu cámara. (Cuadro de {foto.archivo}.)</div>
      <div className="zona-caja" ref={caja} onPointerDown={bajar} onPointerMove={mover} onPointerUp={soltar}>
        <img src={foto.imagen} alt="Un cuadro de tu grabación" draggable={false} />
        {zona && (
          <div
            className={`zona-marca ${modo === "tapar" ? "zona-tapar" : "zona-cortar"}`}
            style={{ left: `${zona.x}%`, top: `${zona.y}%`, width: `${zona.w}%`, height: `${zona.h}%` }}
          />
        )}
      </div>
      <div className="zona-opciones">
        <label>
          <input type="radio" name="zona-modo" checked={modo === "tapar"} onChange={() => setModo("tapar")} /> Tapar la cámara con negro
        </label>
        <label>
          <input type="radio" name="zona-modo" checked={modo === "recortar"} onChange={() => setModo("recortar")} /> Cortar ese lado del video (queda la parte más grande sin la cámara)
        </label>
      </div>
      <div className="lives-acciones">
        <button className="btn btn-primary" disabled={!zona} onClick={() => guardar(zona)}>Guardar zona</button>
        {ajustes.camara && <button className="btn" onClick={() => guardar(null)}>Quitar zona (no tapar nada)</button>}
        <button className="btn" onClick={alCerrar}>Cancelar</button>
      </div>
    </div>
  );
}

const ESTADO = { esperando: "⏳", cortando: "✂️", listo: "✅", error: "❌", cancelado: "⛔" };

export default function RecortesPanel({ live, datos, refrescar, pedir, hayMomentos }) {
  const [editandoZona, setEditandoZona] = useState(false);
  const [antes, setAntes] = useState("");
  const [despues, setDespues] = useState("");
  const ajustes = datos?.ajustes;
  useEffect(() => {
    if (!ajustes) return;
    setAntes(String(ajustes.antes));
    setDespues(String(ajustes.despues));
  }, [ajustes?.antes, ajustes?.despues]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!datos) return null;
  const cambioSegundos = String(ajustes.antes) !== antes || String(ajustes.despues) !== despues;
  const deEste = datos.recortes.filter((r) => r.live === live);

  const guardarSegundos = async () => {
    const res = await pedir("updateAjustesRecorte", { antes: Number(antes), despues: Number(despues) });
    if (!res?.ok) avisar(res?.error || "No se pudo guardar.", "error", "recortes-segundos");
    refrescar();
  };
  const todos = async () => {
    const res = await pedir("recortar", { id: live, todos: true });
    if (!res?.ok) avisar(res?.error || "No se pudieron agregar los recortes.", "error", "recortes-todos");
    else {
      const extra = res.sinGrabacion ? ` (${res.sinGrabacion} sin grabación)` : "";
      avisar(res.agregados ? `${res.agregados} recortes en la fila${extra}.` : `No hay recortes nuevos que hacer${extra}.`, "ok", "recortes-todos");
    }
    refrescar();
  };
  const cancelar = async (id) => {
    const res = await pedir("cancelarRecorte", { id });
    if (!res?.ok) avisar(res?.error || "No se pudo cancelar.", "error", "recortes-cancelar");
    refrescar();
  };

  const zonaTexto = !ajustes.camara ? "sin marcar (no se tapa nada)" : ajustes.modo === "tapar" ? "marcada: se tapa con negro" : "marcada: se corta ese lado";

  return (
    <div className="recortes">
      <div className="recortes-ajustes">
        <label className="lives-campo">
          <span>Segundos antes</span>
          <input className="form-input recortes-num" type="number" min="0" max="300" value={antes} onChange={(e) => setAntes(e.target.value)} />
        </label>
        <label className="lives-campo">
          <span>Segundos después</span>
          <input className="form-input recortes-num" type="number" min="0" max="300" value={despues} onChange={(e) => setDespues(e.target.value)} />
        </label>
        {cambioSegundos && <button className="btn btn-chico btn-primary" onClick={guardarSegundos}>Guardar</button>}
        <div className="recortes-zona">
          Zona de la cámara: <strong>{zonaTexto}</strong>
          <button className="btn btn-chico" onClick={() => setEditandoZona(true)}>{ajustes.camara ? "Cambiar zona" : "Marcar la zona de la cámara"}</button>
        </div>
      </div>
      {editandoZona && <ZonaCamara ajustes={ajustes} pedir={pedir} alGuardar={refrescar} alCerrar={() => setEditandoZona(false)} />}

      {hayMomentos && (
        <div className="lives-acciones">
          <button className="btn btn-primary" onClick={todos}>✂️ Recortar todos los momentos</button>
        </div>
      )}

      {deEste.length > 0 && (
        <ul className="recortes-lista">
          {deEste.map((r) => (
            <li key={r.id} className="recorte">
              <span aria-hidden="true">{ESTADO[r.estado]}</span>
              <div className="recorte-texto">
                <div>
                  {r.tipo === "marcado" ? "Marcado" : "Pico"} · minuto {r.minuto} del LIVE · {Math.round(r.hasta - r.desde)} s
                </div>
                <div className="recorte-detalle">{r.estado === "listo" && r.archivo ? r.archivo : r.detalle}</div>
                {r.estado === "cortando" && (
                  <div className="recorte-barra" role="progressbar" aria-valuenow={Math.round(r.progreso * 100)} aria-valuemin={0} aria-valuemax={100}>
                    <div style={{ width: `${Math.round(r.progreso * 100)}%` }} />
                  </div>
                )}
              </div>
              {(r.estado === "esperando" || r.estado === "cortando") && (
                <button className="btn btn-chico" onClick={() => cancelar(r.id)}>Cancelar</button>
              )}
              {r.estado === "listo" && (
                <button className="btn btn-chico" onClick={() => abrirCarpeta(r.carpeta)}>📁 Abrir carpeta</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="sim-hint">
        Los recortes se guardan en tu PC, en «Recortes StreamSync» junto a tus grabaciones. StreamSync no publica nada. Durante un LIVE esperan y
        empiezan solos cuando termina.
      </div>
    </div>
  );
}
