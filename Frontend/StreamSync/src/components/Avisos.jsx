// components/Avisos.jsx
//
// Avisos en pantalla (esquina inferior derecha). Muestra lo que manda el
// servidor (un archivo recuperado, algo que no se pudo guardar...) y lo que
// pidan los paneles con avisar(). Los avisos de error se quedan hasta que se
// cierran; los demás se van solos.
import React, { useEffect, useState } from "react";
import socket from "../services/socketService";
import { onAviso } from "../services/avisos";

const DURACION_MS = { info: 4000, ok: 2500, warn: 12000 };

export default function Avisos() {
  const [lista, setLista] = useState([]);

  useEffect(() => {
    const timers = new Map();
    const agregar = (aviso) => {
      if (!aviso?.message) return;
      // Un mismo aviso repetido (por ejemplo «Guardado» al mover un control)
      // se queda como uno solo y vuelve a contar su tiempo.
      const id = aviso.level === "ok" ? `ok:${aviso.message}` : aviso.id || `${Date.now()}_${Math.random()}`;
      setLista((prev) =>
        prev.some((a) => a.id === id)
          ? prev.map((a) => (a.id === id ? { ...aviso, id } : a))
          : [...prev, { ...aviso, id }].slice(-5)
      );
      const ms = DURACION_MS[aviso.level];
      if (ms) {
        clearTimeout(timers.get(id));
        timers.set(id, setTimeout(() => {
          timers.delete(id);
          setLista((prev) => prev.filter((a) => a.id !== id));
        }, ms));
      }
    };
    const agregarVarios = (avisos) => Array.isArray(avisos) && avisos.forEach(agregar);

    socket.on("aviso", agregar);
    socket.on("avisos", agregarVarios);
    const quitarLocal = onAviso(agregar);
    return () => {
      timers.forEach(clearTimeout);
      socket.off("aviso", agregar);
      socket.off("avisos", agregarVarios);
      quitarLocal();
    };
  }, []);

  if (lista.length === 0) return null;

  return (
    <div className="avisos" role="status" aria-live="polite">
      {lista.map((a) => (
        <div key={a.id} className={`aviso aviso-${a.level || "info"}`}>
          <span className="aviso-texto">{a.message}</span>
          <button
            className="aviso-cerrar"
            aria-label="Cerrar aviso"
            onClick={() => setLista((prev) => prev.filter((x) => x.id !== a.id))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
