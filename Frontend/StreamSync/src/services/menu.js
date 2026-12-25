// services/menu.js
//
// El menú del panel: cuatro secciones («En vivo», «Alertas y sonidos»,
// «Mis LIVE» y «Ajustes») más «Extras» con lo que se usa menos. Todas las
// páginas de antes siguen aquí; solo cambiaron de lugar y de nombre.
// Los títulos de cada página salen también de aquí.

export const SECCIONES = [
  {
    clave: "envivo",
    titulo: "En vivo",
    paginas: [
      { key: "preparar", icon: "✅", label: "Preparar directo" },
      { key: "dashboard", icon: "📊", label: "Resumen en vivo" },
      { key: "chat", icon: "💬", label: "Chat unido" },
      { key: "events", icon: "📋", label: "Eventos" },
      { key: "botones", icon: "📱", label: "Botones del celular", titulo: "Botones para el celular / Stream Deck" },
    ],
  },
  {
    clave: "alertas",
    titulo: "Alertas y sonidos",
    paginas: [
      { key: "misAlertas", icon: "🎬", label: "Mis alertas" },
      { key: "stickers", icon: "🔊", label: "Sonidos de stickers" },
      { key: "alerts", icon: "🔔", label: "Alertas sencillas" },
      { key: "entrances", icon: "👑", label: "Entradas de Superfans" },
      { key: "overlay", icon: "🎨", label: "Capas en pantalla" },
      { key: "simulator", icon: "🧪", label: "Probar alertas" },
    ],
  },
  {
    clave: "mislives",
    titulo: "Mis LIVE",
    paginas: [{ key: "misLives", icon: "📈", label: "Mis LIVE" }],
  },
  {
    clave: "ajustes",
    titulo: "Ajustes",
    paginas: [{ key: "settings", icon: "⚙️", label: "Ajustes" }],
  },
  {
    clave: "extras",
    titulo: "Extras",
    plegable: true,
    paginas: [
      { key: "automation", icon: "🧩", label: "Automatización" },
      { key: "minecraft", icon: "⛏️", label: "Minecraft" },
      { key: "games", icon: "🎮", label: "Juegos" },
      { key: "giftMenu", icon: "🃏", label: "Menú de regalos" },
      { key: "spotify", icon: "🎵", label: "Spotify" },
      { key: "wordle", icon: "🟩", label: "Wordle" },
      { key: "kick", icon: "🟢", label: "Kick" },
    ],
  },
];

export const PAGINAS = SECCIONES.flatMap((s) => s.paginas.map((p) => ({ ...p, seccion: s.clave })));

export function tituloDe(key) {
  const p = PAGINAS.find((x) => x.key === key);
  return p ? p.titulo || p.label : "StreamSync";
}

export function seccionDe(key) {
  return PAGINAS.find((x) => x.key === key)?.seccion || null;
}
