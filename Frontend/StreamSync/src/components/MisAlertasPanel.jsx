// components/MisAlertasPanel.jsx
//
// «Mis alertas»: tu página de alertas (la de tu personaje), servida por
// StreamSync. Aquí se importa la carpeta una vez y se cambian frases, volumen
// y qué alertas salen. El diseño no cambia.
import React, { useCallback, useEffect, useState } from "react";
import socket from "../services/socketService";
import { avisar } from "../services/avisos";

const NOMBRES = {
  seguidor: "Seguidor",
  suscriptor: "Suscripción",
  heartMe: "Heart Me",
  heartMes: "Heart Me (varios del mismo)",
  rosa: "Rosa",
  rosas: "Rosas (varias del mismo)",
  regalo: "Otros regalos",
  regalos: "Otros regalos (varios)",
  variosSeguidores: "Varios seguidores a la vez",
  variosHeartMe: "Varios Heart Me a la vez",
  variosRosas: "Varias rosas a la vez",
};
const nombre = (key) => NOMBRES[key] || key;

// Para «Probar»: eventos de prueba (no cuentan en estadísticas).
const PRUEBAS = {
  seguidor: { kind: "follow" },
  suscriptor: { kind: "subscribe" },
  heartMe: { kind: "gift", giftId: 7934, giftName: "Heart Me", diamonds: 1 },
  rosa: { kind: "gift", giftId: 5655, giftName: "Rose", diamonds: 1 },
  regalo: { kind: "gift", giftId: 11046, giftName: "Galaxy", diamonds: 1000 },
};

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

function Frase({ clave, valor, onGuardar }) {
  const [texto, setTexto] = useState(valor);
  useEffect(() => setTexto(valor), [valor]);
  return (
    <label className="mis-frase">
      <span className="form-label">{nombre(clave)}</span>
      <input
        className="form-input"
        maxLength={200}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={() => texto !== valor && onGuardar(clave, texto)}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      />
    </label>
  );
}

export default function MisAlertasPanel() {
  const [estado, setEstado] = useState(null);
  const [carpeta, setCarpeta] = useState("");
  const [importando, setImportando] = useState(false);
  const [pausadas, setPausadas] = useState(false);

  const cargar = useCallback(() => {
    socket.emit("getMisAlertas", (s) => {
      if (!s) return;
      setEstado(s);
      setCarpeta((c) => c || s.origen || s.sugerida || "");
    });
  }, []);

  useEffect(() => {
    cargar();
    const onConfig = (config) => setEstado((s) => (s ? { ...s, config } : s));
    // Pausa de alertas (botones del celular, Stream Deck o este panel).
    const onControl = (c) => typeof c?.pausadas === "boolean" && setPausadas(c.pausadas);
    socket.on("misAlertasConfig", onConfig);
    socket.on("alertControl", onControl);
    socket.on("connect", cargar);
    return () => {
      socket.off("misAlertasConfig", onConfig);
      socket.off("alertControl", onControl);
      socket.off("connect", cargar);
    };
  }, [cargar]);

  const importar = useCallback(() => {
    setImportando(true);
    socket.emit("importarMisAlertas", { carpeta }, (res) => {
      setImportando(false);
      // Si falla, el servidor manda el motivo como aviso en pantalla.
      if (res?.ok) {
        setEstado(res);
        avisar(`Listo: ${res.archivos} archivos copiados. Tu carpeta original no se tocó.`, "ok");
      }
    });
  }, [carpeta]);

  const guardar = useCallback((cambio) => {
    socket.emit("updateMisAlertas", cambio, (res) => {
      if (res?.ok) setEstado((s) => ({ ...s, config: res.config }));
    });
  }, []);

  const control = useCallback((accion) => {
    // El aviso en pantalla lo manda StreamSync (el mismo que con los botones).
    socket.emit("controlAlertas", { accion }, (res) => {
      if (res?.ok) setPausadas(res.pausadas);
    });
  }, []);

  const probar = useCallback((tipo) => {
    const payload = PRUEBAS[tipo];
    if (!payload) return;
    socket.emit("simulate", payload, (res) => res?.ok && avisar(`Prueba enviada: ${nombre(tipo)}.`, "info", "simulador"));
  }, []);

  if (!estado) {
    return (
      <div className="page-enter">
        <div className="panel">
          <div className="empty-state-text">Cargando…</div>
        </div>
      </div>
    );
  }

  const { config } = estado;
  const frases = Object.entries(config.textos).filter(([, v]) => typeof v === "string");

  return (
    <div className="page-enter">
      <div className="panel">
        <div className="panel-header">
          <div>
            <div className="panel-title">🎬 Mis alertas</div>
            <div className="panel-subtitle">
              Tu página de alertas (la de tu personaje), servida por StreamSync. El diseño no cambia:
              solo eliges las frases, el volumen y qué alertas salen.
            </div>
          </div>
        </div>

        <div className="sim-row mis-importar">
          <label className="form-label" htmlFor="mis-carpeta">Carpeta de tu página de alertas</label>
          <input
            id="mis-carpeta"
            className="form-input"
            value={carpeta}
            placeholder="C:\\...\\alertas"
            onChange={(e) => setCarpeta(e.target.value)}
          />
          <button className="btn btn-primary" onClick={importar} disabled={importando || !carpeta.trim()}>
            {importando ? "Copiando…" : estado.importada ? "🔄 Volver a importar" : "📥 Importar"}
          </button>
          <span className="sim-hint">
            Se hace una copia: tu carpeta no se toca. Si vuelves a importar, se guarda copia de la anterior
            y se respetan las frases que cambiaste aquí.
          </span>
        </div>

        {estado.importada && (
          <>
            <div className="panel-title boton-subtitulo">🔗 Dirección para Streamlabs</div>
            {estado.urls.map((url) => (
              <div key={url} className="boton-fila">
                <code className="boton-url boton-info">{url}</code>
                <div className="boton-acciones">
                  <button className="btn" onClick={() => copiar(url)}>📋 Copiar</button>
                </div>
              </div>
            ))}
            <div className="sim-hint">
              En Streamlabs, abre la fuente de navegador de tus alertas y pon esta dirección. Para volver como
              antes, pon la dirección de siempre. Tu público no ve ningún cambio hasta que tú cambies la fuente.
            </div>
          </>
        )}
      </div>

      {estado.importada && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">✏️ Frases, volumen y encendido</div>
            <label className="sticker-filter" style={{ margin: 0 }}>
              <input
                type="checkbox"
                checked={config.encendido}
                onChange={(e) => guardar({ encendido: e.target.checked })}
              />
              Alertas encendidas
            </label>
          </div>
          <div className="sim-hint" style={{ marginBottom: 10 }}>
            Los cambios llegan al momento a la página abierta en Streamlabs. {"{regalo}"} pone el nombre del
            regalo y {"{cantidad}"} cuántos mandó.
          </div>

          <div className="mis-tipos">
            {config.tipos.map((tipo) => (
              <div key={tipo} className="mis-tipo">
                <label className="sticker-filter" style={{ margin: 0 }}>
                  <input
                    type="checkbox"
                    checked={!config.apagadas[tipo]}
                    onChange={(e) => guardar({ apagadas: { [tipo]: !e.target.checked } })}
                  />
                  {nombre(tipo)}
                </label>
                {PRUEBAS[tipo] && (
                  <button className="btn" onClick={() => probar(tipo)}>▶ Probar</button>
                )}
              </div>
            ))}
          </div>

          <div className="mis-frases">
            {frases.map(([clave, valor]) => (
              <Frase key={clave} clave={clave} valor={valor} onGuardar={(k, v) => guardar({ textos: { [k]: v } })} />
            ))}
          </div>

          {typeof config.textos.volumen === "number" && (
            <div className="sim-row">
              <label className="form-label">Volumen: {Math.round(config.textos.volumen * 100)}%</label>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                defaultValue={config.textos.volumen}
                key={`vol-${config.textos.volumen}`}
                onPointerUp={(e) => guardar({ textos: { volumen: parseFloat(e.target.value) } })}
                onKeyUp={(e) => guardar({ textos: { volumen: parseFloat(e.target.value) } })}
                className="volume-slider"
              />
            </div>
          )}

          {typeof config.textos.asomarse === "number" && (
            <div className="sim-row">
              <label className="form-label" htmlFor="mis-asomarse">
                Cada cuántos segundos se asoma el personaje cuando no pasa nada (0 = nunca)
              </label>
              <input
                id="mis-asomarse"
                type="number"
                min="0"
                max="600"
                className="form-input"
                defaultValue={config.textos.asomarse}
                key={`aso-${config.textos.asomarse}`}
                onBlur={(e) => guardar({ textos: { asomarse: Number(e.target.value) } })}
              />
              <span className="sim-hint">Si estaba en 0, recarga la fuente en Streamlabs para que empiece a asomarse.</span>
            </div>
          )}
        </div>
      )}

      {estado.importada && (
        <div className="panel">
          <div className="panel-header">
            <div className="panel-title">🚦 Orden de las alertas</div>
            <div className="boton-acciones">
              <button className="btn" onClick={() => control("saltar")}>⏭ Saltar la que se ve</button>
              <button
                className={`btn ${pausadas ? "btn-primary" : ""}`}
                onClick={() => control(pausadas ? "seguir" : "pausar")}
              >
                {pausadas ? "▶ Seguir" : "⏸ Pausar"}
              </button>
            </div>
          </div>
          {pausadas && (
            <div className="mis-pausa">⏸ Alertas en pausa: las que lleguen esperan hasta que toques «Seguir».</div>
          )}
          <ul className="mis-reglas">
            <li>Los regalos grandes salen primero (el más grande antes).</li>
            <li>El mismo regalo de la misma persona sale en una sola alerta: «x5».</li>
            <li>3 o más del mismo tipo salen juntas, como ya hacía tu página.</li>
            <li>Si una alerta ya saldría más de 30 segundos tarde, no sale. El tiempo en pausa no cuenta.</li>
          </ul>
          <div className="sim-row">
            <label className="form-label" htmlFor="mis-grande">Regalo grande desde (monedas en total)</label>
            <input
              id="mis-grande"
              type="number"
              min="1"
              max="1000000"
              className="form-input"
              defaultValue={config.regaloGrande}
              key={`grande-${config.regaloGrande}`}
              onBlur={(e) => Number(e.target.value) !== config.regaloGrande && guardar({ regaloGrande: Number(e.target.value) })}
            />
            <span className="sim-hint">
              Cuenta el total: 5 Donas de 30 monedas = 150. Saltar y pausar también están en 📱 Botones (celular y
              Stream Deck).
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
