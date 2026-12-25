// components/MisLivesPanel.jsx
//
// «Mis LIVE»: la lista de directos guardados con sus números, la gráfica
// minuto a minuto de uno, comparar dos lado a lado, una etiqueta por LIVE
// (por ejemplo «con música») y la tabla para Excel.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";
import GraficaMinutos from "./GraficaMinutos";
import MejoresMomentos from "./MejoresMomentos";
import RecortesPanel from "./RecortesPanel";
import { useRecortes } from "../hooks/useRecortes";
import { METRICAS, SERIES, comparar, duracionTexto, fechaTexto, numero, porEtiqueta } from "../services/misLives";

const COLOR_A = "var(--viz-1)";
const COLOR_B = "var(--viz-2)";

function pedir(evento, datos) {
  return new Promise((resolve) => {
    const responder = (err, res) => resolve(err ? { ok: false, error: "StreamSync no responde. Revisa que la app siga abierta." } : res);
    if (datos === undefined) socket.timeout(8000).emit(evento, responder);
    else socket.timeout(8000).emit(evento, datos, responder);
  });
}

async function abrirCarpeta() {
  if (window.streamsync?.abrirCarpetaLives) {
    const res = await window.streamsync.abrirCarpetaLives().catch(() => null);
    if (!res?.ok) avisar(res?.error || "No se pudo abrir la carpeta de tus LIVE.", "error");
    return;
  }
  const res = await pedir("getLivesFolder");
  if (res?.path) avisar(`Tus LIVE se guardan en: ${res.path}`, "info");
  else avisar("No se pudo saber dónde están tus LIVE.", "error");
}

function Cifra({ nombre, valor }) {
  return (
    <div className="lives-cifra">
      <div className="lives-cifra-valor">{valor}</div>
      <div className="lives-cifra-nombre">{nombre}</div>
    </div>
  );
}

function valorMetrica(clave, l) {
  return clave === "duracionMin" ? duracionTexto(l.duracionMin) : numero(l[clave]);
}

function EditorEtiqueta({ live, etiquetas, alGuardar }) {
  const [etiqueta, setEtiqueta] = useState(live.etiqueta || "");
  const [nota, setNota] = useState(live.nota || "");
  useEffect(() => {
    setEtiqueta(live.etiqueta || "");
    setNota(live.nota || "");
  }, [live.id, live.etiqueta, live.nota]);
  const cambio = etiqueta !== (live.etiqueta || "") || nota !== (live.nota || "");

  const guardar = async () => {
    const res = await pedir("updateNotaLive", { id: live.id, etiqueta, nota });
    if (!res?.ok) avisar(res?.error || "No se pudo guardar la etiqueta.", "error", "lives-nota");
    else alGuardar();
  };

  return (
    <div className="lives-etiqueta">
      <label className="lives-campo">
        <span>Etiqueta</span>
        <input className="form-input" list="lives-etiquetas" maxLength={40} value={etiqueta} placeholder="por ejemplo: con música" onChange={(e) => setEtiqueta(e.target.value)} />
        <datalist id="lives-etiquetas">
          {etiquetas.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </label>
      <label className="lives-campo lives-campo-nota">
        <span>Nota</span>
        <input className="form-input" maxLength={500} value={nota} placeholder="qué cambió en este LIVE" onChange={(e) => setNota(e.target.value)} />
      </label>
      {etiquetas.length > 0 && (
        <div className="lives-rapidas">
          {etiquetas.map((t) => (
            <button key={t} className={`btn btn-chico ${t === etiqueta ? "btn-primary" : ""}`} onClick={() => setEtiqueta(t)}>
              {t}
            </button>
          ))}
        </div>
      )}
      <button className="btn btn-primary" disabled={!cambio} onClick={guardar}>
        Guardar
      </button>
    </div>
  );
}

function ElegirSerie({ serie, setSerie }) {
  return (
    <div className="lives-series" role="group" aria-label="Qué ver en la gráfica">
      {SERIES.map((s) => (
        <button key={s.clave} className={`btn btn-chico ${serie === s.clave ? "btn-primary" : ""}`} onClick={() => setSerie(s.clave)}>
          {s.nombre}
        </button>
      ))}
    </div>
  );
}

function TablaMinutos({ minutos }) {
  return (
    <div className="lives-tabla-caja">
      <table className="lives-tabla lives-tabla-num">
        <thead>
          <tr>
            <th>Minuto</th>
            {SERIES.map((s) => (
              <th key={s.clave}>{s.nombre}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {minutos.map((m) => (
            <tr key={m.minuto}>
              <td>{m.minuto}</td>
              {SERIES.map((s) => (
                <td key={s.clave}>{numero(m[s.clave])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Detalle({ detalle, etiquetas, alGuardar }) {
  const [serie, setSerie] = useState("espectadores");
  const [verTabla, setVerTabla] = useState(false);
  const [momentos, setMomentos] = useState(null);
  const [vuelta, setVuelta] = useState(0);
  const { datos: recortes, refrescar: refrescarRecortes } = useRecortes(pedir);
  const l = detalle.resumen;

  const recortarUno = async (m) => {
    const res = await pedir("recortar", { id: l.id, clave: m.clave });
    if (!res?.ok) avisar(res?.error || "No se pudo agregar el recorte.", "error", "recortes-uno");
    else avisar(`Recorte del minuto ${m.minuto} en la fila.`, "ok", "recortes-uno");
    refrescarRecortes();
  };

  useEffect(() => {
    let vigente = true;
    setMomentos(null);
    pedir("verMomentos", l.id).then((res) => {
      if (!vigente) return;
      if (res?.ok) setMomentos(res);
      else avisar(res?.error || "No se pudieron buscar los mejores momentos.", "error", "lives-momentos");
    });
    return () => {
      vigente = false;
    };
  }, [l.id, detalle, vuelta]);

  const nombreSerie = SERIES.find((s) => s.clave === serie)?.nombre;
  const series = [{ nombre: nombreSerie, color: COLOR_A, puntos: detalle.minutos.map((m) => ({ minuto: m.minuto, valor: m[serie] })) }];
  const marcas = (momentos?.momentos || []).filter((m) => m.minuto != null).map((m) => ({ minuto: m.minuto, texto: `${m.tipo === "marcado" ? "Lo marcaste" : "Pico"}: ${m.quepaso}` }));

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">
            {fechaTexto(l.inicio)} {l.enCurso && <span className="lives-vivo">EN VIVO</span>}
          </div>
          <div className="panel-subtitle">
            @{l.usuario || "—"} · {duracionTexto(l.duracionMin)}
            {l.etiqueta ? ` · ${l.etiqueta}` : ""}
          </div>
        </div>
      </div>
      <div className="lives-cifras">
        {METRICAS.map((m) => (
          <Cifra key={m.clave} nombre={m.nombre} valor={valorMetrica(m.clave, l)} />
        ))}
      </div>
      <ElegirSerie serie={serie} setSerie={setSerie} />
      <div className="lives-grafica-titulo">{nombreSerie} por minuto</div>
      <GraficaMinutos series={series} titulo={`${nombreSerie} por minuto`} marcas={marcas} />
      {marcas.length > 0 && <div className="sim-hint">Las líneas punteadas son los mejores momentos (abajo está la lista).</div>}
      <button className="btn btn-chico" onClick={() => setVerTabla((v) => !v)}>
        {verTabla ? "Ocultar los números por minuto" : "Ver los números por minuto"}
      </button>
      {verTabla && <TablaMinutos minutos={detalle.minutos} />}
      <EditorEtiqueta live={l} etiquetas={etiquetas} alGuardar={alGuardar} />
      <div className="lives-seccion">⭐ Mejores momentos</div>
      <MejoresMomentos
        datos={momentos}
        pedir={pedir}
        alCambiarCarpeta={() => setVuelta((v) => v + 1)}
        accionExtra={(m) => (
          <button className="btn btn-chico" disabled={!m.grabacion} title={m.grabacion ? "Cortar este momento de la grabación" : m.sinGrabacion} onClick={() => recortarUno(m)}>
            ✂️ Recortar
          </button>
        )}
      />
      <div className="lives-seccion">✂️ Recortes</div>
      <RecortesPanel live={l.id} datos={recortes} refrescar={refrescarRecortes} pedir={pedir} hayMomentos={!!momentos?.momentos?.some((m) => m.grabacion)} />
    </div>
  );
}

function Comparar({ a, b }) {
  const [serie, setSerie] = useState("espectadores");
  const filas = comparar(a.resumen, b.resumen);
  const nombreSerie = SERIES.find((s) => s.clave === serie)?.nombre;
  const etiquetaDe = (l, letra) => `${letra}: ${fechaTexto(l.resumen.inicio)}${l.resumen.etiqueta ? ` (${l.resumen.etiqueta})` : ""}`;
  const series = [
    { nombre: etiquetaDe(a, "A"), color: COLOR_A, puntos: a.minutos.map((m) => ({ minuto: m.minuto, valor: m[serie] })) },
    { nombre: etiquetaDe(b, "B"), color: COLOR_B, puntos: b.minutos.map((m) => ({ minuto: m.minuto, valor: m[serie] })) },
  ];
  const signo = (n) => (n > 0 ? `+${numero(n)}` : numero(n));

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">⚖️ Comparar dos LIVE</div>
          <div className="panel-subtitle">A es el más antiguo; la diferencia es cuánto cambió B. La gráfica alinea los dos desde su primer minuto.</div>
        </div>
      </div>
      <table className="lives-tabla lives-tabla-num lives-comparar">
        <thead>
          <tr>
            <th />
            <th>
              <i className="lives-llave" style={{ background: COLOR_A }} /> A · {fechaTexto(a.resumen.inicio)}
            </th>
            <th>
              <i className="lives-llave" style={{ background: COLOR_B }} /> B · {fechaTexto(b.resumen.inicio)}
            </th>
            <th>Diferencia</th>
          </tr>
        </thead>
        <tbody>
          {filas.map((f) => (
            <tr key={f.clave}>
              <td>{f.nombre}</td>
              <td>{f.clave === "duracionMin" ? duracionTexto(f.a) : numero(f.a)}</td>
              <td>{f.clave === "duracionMin" ? duracionTexto(f.b) : numero(f.b)}</td>
              <td>
                {f.clave === "duracionMin" ? `${f.diferencia > 0 ? "+" : ""}${f.diferencia} min` : signo(f.diferencia)}
                {f.porcentaje != null && f.diferencia !== 0 && <span className="lives-pct"> ({f.porcentaje > 0 ? "+" : ""}{f.porcentaje}%)</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ElegirSerie serie={serie} setSerie={setSerie} />
      <div className="lives-grafica-titulo">{nombreSerie} por minuto</div>
      <GraficaMinutos series={series} titulo={`${nombreSerie} por minuto: A y B`} />
    </div>
  );
}

function PorEtiqueta({ lives }) {
  const grupos = porEtiqueta(lives);
  if (grupos.length === 0) return null;
  const mostrar = METRICAS.filter((m) => m.clave !== "compartidos");
  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">🏷️ Promedio por etiqueta</div>
          <div className="panel-subtitle">Por ejemplo, tus LIVE «con música» frente a «sin música».</div>
        </div>
      </div>
      <div className="lives-tabla-caja">
        <table className="lives-tabla lives-tabla-num">
          <thead>
            <tr>
              <th>Etiqueta</th>
              <th>LIVE</th>
              {mostrar.map((m) => (
                <th key={m.clave}>{m.nombre}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <tr key={g.etiqueta}>
                <td>{g.etiqueta}</td>
                <td>{g.lives}</td>
                {mostrar.map((m) => (
                  <td key={m.clave}>{valorMetrica(m.clave, g.promedio)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function MisLivesPanel() {
  const [lista, setLista] = useState(null);
  const [elegido, setElegido] = useState(null);
  const [detalle, setDetalle] = useState(null);
  const [marcados, setMarcados] = useState([]); // para comparar (hasta 2)
  const [comparacion, setComparacion] = useState(null);
  const [filtro, setFiltro] = useState("");

  const cargar = useCallback(async () => {
    const res = await pedir("verMisLives");
    if (!res?.ok) {
      avisar(res?.error || "No se pudo leer la lista de tus LIVE.", "error", "lives-lista");
      setLista((l) => l || { lives: [], etiquetas: [] });
      return;
    }
    setLista(res);
    setElegido((id) => id ?? res.lives.find((l) => !l.sinDatos)?.id ?? null);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  useEffect(() => {
    if (!elegido) return undefined;
    let vigente = true;
    pedir("verLive", elegido).then((res) => {
      if (!vigente) return;
      if (res?.ok) setDetalle(res);
      else avisar(res?.error || "No se pudo abrir ese LIVE.", "error", "lives-detalle");
    });
    return () => {
      vigente = false;
    };
  }, [elegido, lista]);

  useEffect(() => {
    if (marcados.length !== 2) {
      setComparacion(null);
      return undefined;
    }
    let vigente = true;
    Promise.all(marcados.map((id) => pedir("verLive", id))).then(([a, b]) => {
      if (!vigente) return;
      // A es el más antiguo: la diferencia se lee como «cuánto cambió».
      if (a?.ok && b?.ok) setComparacion((a.resumen.inicio ?? 0) <= (b.resumen.inicio ?? 0) ? { a, b } : { a: b, b: a });
      else avisar("No se pudieron abrir los dos LIVE para compararlos.", "error", "lives-comparar");
    });
    return () => {
      vigente = false;
    };
  }, [marcados, lista]);

  const exportar = async () => {
    const res = await pedir("exportarMisLives");
    if (res?.ok) avisar(`Listo: ${res.lives} LIVE en ${res.archivo}`, "ok", "lives-excel");
    else avisar(res?.error || "No se pudo hacer la tabla.", "error", "lives-excel");
  };

  const marcar = (id) =>
    setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id].slice(-2)));

  const visibles = useMemo(() => (lista?.lives || []).filter((l) => !filtro || l.etiqueta === filtro), [lista, filtro]);

  if (!lista) {
    return (
      <div className="page-enter">
        <div className="panel">
          <div className="empty-state-text">Cargando tus LIVE…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">📈 Mis LIVE</div>
            <div className="panel-subtitle">Cada LIVE se guarda solo mientras estás conectado. Toca uno para ver su gráfica; marca dos para compararlos.</div>
          </div>
        </div>
        <div className="lives-acciones">
          <button className="btn" onClick={cargar}>🔄 Actualizar</button>
          <button className="btn" onClick={exportar} disabled={!lista.lives.length}>📄 Tabla para Excel</button>
          <button className="btn" onClick={abrirCarpeta}>📁 Abrir carpeta</button>
          {lista.etiquetas.length > 0 && (
            <label className="lives-filtro">
              Ver:
              <select className="form-input" value={filtro} onChange={(e) => setFiltro(e.target.value)}>
                <option value="">Todos</option>
                {lista.etiquetas.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        {lista.lives.length === 0 ? (
          <div className="empty-state-text">Todavía no hay LIVE guardados. Se guardan solos cuando conectas StreamSync a tu LIVE de TikTok.</div>
        ) : (
          <div className="lives-tabla-caja">
            <table className="lives-tabla lives-tabla-num lives-lista">
              <thead>
                <tr>
                  <th title="Marca dos para compararlos">Comparar</th>
                  <th>Fecha</th>
                  <th>Duración</th>
                  <th>Pico</th>
                  <th>Promedio</th>
                  <th>Entradas</th>
                  <th>Seguidores</th>
                  <th>Regalos</th>
                  <th>Monedas</th>
                  <th>Etiqueta</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((l) => (
                  <tr key={l.id} className={l.id === elegido ? "lives-elegido" : ""} onClick={() => !l.sinDatos && setElegido(l.id)}>
                    <td onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Comparar el LIVE del ${fechaTexto(l.inicio)}`}
                        disabled={l.sinDatos}
                        checked={marcados.includes(l.id)}
                        onChange={() => marcar(l.id)}
                      />
                    </td>
                    <td>
                      {l.sinDatos ? l.id : fechaTexto(l.inicio)} {l.enCurso && <span className="lives-vivo">EN VIVO</span>}
                    </td>
                    <td>{l.sinDatos ? "sin datos" : duracionTexto(l.duracionMin)}</td>
                    <td>{numero(l.espectadoresPico)}</td>
                    <td>{numero(l.espectadoresPromedio)}</td>
                    <td>{numero(l.entradas)}</td>
                    <td>{numero(l.seguidores)}</td>
                    <td>{numero(l.regalos)}</td>
                    <td>{numero(l.monedas)}</td>
                    <td>{l.etiqueta}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {marcados.length === 1 && <div className="sim-hint">Marca otro LIVE para compararlos.</div>}
      </div>

      {comparacion && <Comparar a={comparacion.a} b={comparacion.b} />}
      {detalle && <Detalle detalle={detalle} etiquetas={lista.etiquetas} alGuardar={cargar} />}
      <PorEtiqueta lives={lista.lives} />
    </div>
  );
}
