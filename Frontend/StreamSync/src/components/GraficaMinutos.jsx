// components/GraficaMinutos.jsx
//
// Gráfica de un número minuto a minuto (por ejemplo, espectadores). Una o dos
// líneas (para comparar dos LIVE), un solo eje, y al pasar el mouse una línea
// vertical con el valor de cada LIVE en ese minuto.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { marcasEje, corto, minutoTexto, numero } from "../services/misLives";

const ALTO = 240;
const M = { arriba: 14, derecha: 16, abajo: 30, izquierda: 48 };

export default function GraficaMinutos({ series, titulo, marcas = [] }) {
  const caja = useRef(null);
  const [punto, setPunto] = useState(null); // minuto bajo el mouse
  // El ancho real en pantalla: así los textos del eje no se agrandan ni se
  // achican con la ventana.
  const [ANCHO, setAncho] = useState(760);
  useEffect(() => {
    const el = caja.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const medir = () => setAncho(Math.max(320, Math.round(el.clientWidth)));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { maxX, ticksY, x, y } = useMemo(() => {
    const maxXCalc = Math.max(1, ...series.map((s) => (s.puntos.length ? s.puntos.at(-1).minuto : 0)));
    const maxY = Math.max(0, ...series.flatMap((s) => s.puntos.map((p) => p.valor)));
    const ticks = marcasEje(maxY);
    const topY = ticks.at(-1) || 1;
    const ancho = ANCHO - M.izquierda - M.derecha;
    const alto = ALTO - M.arriba - M.abajo;
    return {
      maxX: maxXCalc,
      ticksY: ticks,
      x: (min) => M.izquierda + (min / maxXCalc) * ancho,
      y: (v) => M.arriba + alto - (v / topY) * alto,
    };
  }, [series, ANCHO]);

  // Marcas del eje de abajo: cada 10, 15, 30 o 60 minutos según la duración.
  const ticksX = useMemo(() => {
    const cabe = Math.max(3, Math.floor(ANCHO / 90));
    const paso = [5, 10, 15, 30, 60, 120].find((p) => maxX / p <= cabe) || 240;
    const t = [];
    for (let m = 0; m <= maxX; m += paso) t.push(m);
    return t;
  }, [maxX, ANCHO]);

  const camino = (puntos) => puntos.map((p, i) => `${i ? "L" : "M"}${x(p.minuto).toFixed(1)},${y(p.valor).toFixed(1)}`).join("");
  const base = y(0);

  const mover = (e) => {
    const r = caja.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * ANCHO;
    const min = Math.round(((px - M.izquierda) / (ANCHO - M.izquierda - M.derecha)) * maxX);
    setPunto(Math.max(0, Math.min(maxX, min)));
  };

  const valores = punto == null ? [] : series.map((s) => ({ s, p: s.puntos.find((q) => q.minuto === punto) }));
  const izquierda = punto != null && x(punto) > ANCHO * 0.6;

  return (
    <div className="grafica" role="img" aria-label={titulo}>
      {series.length > 1 && (
        <div className="grafica-leyenda">
          {series.map((s) => (
            <span key={s.nombre}>
              <i style={{ background: s.color }} /> {s.nombre}
            </span>
          ))}
        </div>
      )}
      <div className="grafica-caja" ref={caja}>
        <svg viewBox={`0 0 ${ANCHO} ${ALTO}`} onPointerMove={mover} onPointerLeave={() => setPunto(null)}>
          {ticksY.map((t) => (
            <g key={`y${t}`}>
              <line x1={M.izquierda} x2={ANCHO - M.derecha} y1={y(t)} y2={y(t)} className={t === 0 ? "grafica-base" : "grafica-rejilla"} />
              <text x={M.izquierda - 8} y={y(t) + 4} textAnchor="end" className="grafica-eje">
                {corto(t)}
              </text>
            </g>
          ))}
          {ticksX.map((t) => (
            <text key={`x${t}`} x={x(t)} y={ALTO - 10} textAnchor="middle" className="grafica-eje">
              {minutoTexto(t)}
            </text>
          ))}
          {marcas.map((m) => (
            <g key={`m${m.minuto}-${m.texto}`}>
              <line x1={x(m.minuto)} x2={x(m.minuto)} y1={M.arriba} y2={base} className="grafica-marca" />
              <title>{m.texto}</title>
            </g>
          ))}
          {series.length === 1 && series[0].puntos.length > 1 && (
            <path
              d={`${camino(series[0].puntos)}L${x(series[0].puntos.at(-1).minuto)},${base}L${x(series[0].puntos[0].minuto)},${base}Z`}
              fill={series[0].color}
              opacity="0.1"
            />
          )}
          {series.map((s) => (
            <path key={s.nombre} d={camino(s.puntos)} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {punto != null && (
            <g>
              <line x1={x(punto)} x2={x(punto)} y1={M.arriba} y2={base} className="grafica-cursor" />
              {valores.map(({ s, p }) =>
                p ? <circle key={s.nombre} cx={x(punto)} cy={y(p.valor)} r="4" fill={s.color} className="grafica-punto" /> : null,
              )}
            </g>
          )}
        </svg>
        {punto != null && (
          <div className="grafica-tip" style={izquierda ? { right: `${100 - (x(punto) / ANCHO) * 100 + 2}%` } : { left: `${(x(punto) / ANCHO) * 100 + 2}%` }}>
            <div className="grafica-tip-titulo">Minuto {punto}</div>
            {valores.map(({ s, p }) => (
              <div key={s.nombre} className="grafica-tip-fila">
                <i style={{ background: s.color }} />
                <strong>{p ? numero(p.valor) : "—"}</strong>
                <span>{s.nombre}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
