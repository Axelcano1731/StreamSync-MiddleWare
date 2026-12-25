// components/Sidebar.jsx
//
// Menú del panel con nombres visibles: «En vivo», «Alertas y sonidos»,
// «Mis LIVE», «Ajustes» y «Extras» (plegado; se abre solo si estás en una
// de sus páginas).
import React, { useEffect, useState } from "react";
import { useStickerSounds } from "../context/stickerSoundsStore";
import { SECCIONES, seccionDe } from "../services/menu";

const GUARDA_EXTRAS = "streamsync-menu-extras";

function leerExtras() {
  try {
    return localStorage.getItem(GUARDA_EXTRAS) === "1";
  } catch {
    return false;
  }
}

export default function Sidebar({ currentPage, onNavigate }) {
  // Pastilla roja: stickers nuevos que todavía no tienen sonido.
  const { nuevosSinSonido } = useStickerSounds();
  const badges = { stickers: nuevosSinSonido };
  const [extrasAbierto, setExtrasAbierto] = useState(leerExtras);
  const enExtras = seccionDe(currentPage) === "extras";

  useEffect(() => {
    try {
      localStorage.setItem(GUARDA_EXTRAS, extrasAbierto ? "1" : "0");
    } catch {
      /* sin almacenamiento: solo no se recuerda */
    }
  }, [extrasAbierto]);

  const boton = (item) => (
    <button
      key={item.key}
      className={`sidebar-item ${currentPage === item.key ? "active" : ""}`}
      aria-current={currentPage === item.key ? "page" : undefined}
      onClick={() => onNavigate(item.key)}
    >
      <span className="sidebar-icono" aria-hidden="true">{item.icon}</span>
      <span className="sidebar-texto">{item.label}</span>
      {badges[item.key] > 0 && (
        <span className="sidebar-badge" aria-label={`${badges[item.key]} stickers nuevos sin sonido`} title={`${badges[item.key]} stickers nuevos sin sonido`}>
          {badges[item.key] > 99 ? "99+" : badges[item.key]}
        </span>
      )}
    </button>
  );

  return (
    <nav className="sidebar" aria-label="Menú">
      <div className="sidebar-marca">
        <div className="sidebar-logo">S</div>
        <span>StreamSync</span>
      </div>

      <div className="sidebar-nav">
        {SECCIONES.filter((s) => s.clave !== "ajustes").map((s) => {
          if (s.plegable) {
            const abierto = extrasAbierto || enExtras;
            return (
              <div key={s.clave} className="sidebar-seccion">
                <button className="sidebar-titulo sidebar-plegable" aria-expanded={abierto} onClick={() => setExtrasAbierto((v) => !v)}>
                  {s.titulo} <span aria-hidden="true">{abierto ? "▾" : "▸"}</span>
                </button>
                {abierto && s.paginas.map(boton)}
              </div>
            );
          }
          // Una sección de una sola página («Mis LIVE») va sin título repetido.
          if (s.paginas.length === 1) {
            return (
              <div key={s.clave} className="sidebar-seccion">
                {boton(s.paginas[0])}
              </div>
            );
          }
          return (
            <div key={s.clave} className="sidebar-seccion">
              <div className="sidebar-titulo">{s.titulo}</div>
              {s.paginas.map(boton)}
            </div>
          );
        })}
      </div>

      <div className="sidebar-bottom">{SECCIONES.find((s) => s.clave === "ajustes").paginas.map(boton)}</div>
    </nav>
  );
}
