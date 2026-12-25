// hooks/useRecortes.js
//
// La fila de recortes y sus ajustes (para «Mis LIVE»).
import { useCallback, useEffect, useState } from "react";

// Hook: la fila de recortes y los ajustes. Se actualiza seguido mientras
// hay recortes en marcha.
export function useRecortes(pedir) {
  const [datos, setDatos] = useState(null);
  const refrescar = useCallback(async () => {
    const res = await pedir("verRecortes");
    if (res?.ok) setDatos(res);
  }, [pedir]);
  const activos = (datos?.recortes || []).some((r) => r.estado === "esperando" || r.estado === "cortando");
  useEffect(() => {
    refrescar();
    const t = setInterval(() => {
      if (document.visibilityState !== "hidden") refrescar();
    }, activos ? 1000 : 5000);
    return () => clearInterval(t);
  }, [refrescar, activos]);
  return { datos, refrescar };
}
