import { useEffect, useState } from "react";
import { filaActualizacion } from "../services/actualizacion";

// Ajustes → «Actualizaciones». La app de escritorio cuenta en qué va
// (buscando, descargando, lista, error) y aquí se ve, con la versión
// instalada. Nunca se instala en pleno LIVE.
const LUZ = { ok: "🟢", espera: "🟡", mal: "🔴" };

export default function ActualizacionesPanel() {
  const puente = window.streamsync;
  const hayPuente = Boolean(puente?.estadoActualizacion);
  const [estado, setEstado] = useState(null);

  useEffect(() => {
    if (!hayPuente) return undefined;
    let activo = true;
    puente
      .estadoActualizacion()
      .then((e) => activo && setEstado(e))
      .catch(() => activo && setEstado({ estado: "error", detalle: "La app no respondió." }));
    const dejar = puente.alCambiarActualizacion?.((e) => setEstado(e));
    return () => {
      activo = false;
      dejar?.();
    };
  }, [hayPuente, puente]);

  const fila = hayPuente
    ? filaActualizacion(estado)
    : { estado: "espera", titulo: "Solo en la app de escritorio", detalle: null };

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <div className="panel-title">🔄 Actualizaciones</div>
          <div className="panel-subtitle">
            StreamSync se actualiza sola desde GitHub. Nunca se instala en pleno LIVE.
          </div>
        </div>
      </div>
      <div className={`prep-fila prep-${fila.estado}`}>
        <div className="prep-luz" aria-hidden="true">{LUZ[fila.estado] || "⚪"}</div>
        <div className="prep-texto">
          <div className="prep-nombre">{estado?.version ? `Versión ${estado.version}` : "Versión"}</div>
          <div className="prep-titulo">{fila.titulo}</div>
          {fila.detalle && <div className="prep-detalle">{fila.detalle}</div>}
        </div>
      </div>
    </div>
  );
}
