// Página de ejemplo para las pruebas: misma forma que una página de alertas
// hecha a mano (cola propia, videos por tipo), sin diseño de nadie.
const STREAMSYNC = 'http://localhost:3000';
const ALERTAS = {
  seguidor:   { video: 'seguidor.webm', sonido: 'seguidor.mp3', texto: 1.2, varios: 'variosSeguidores' },
  rosa:       { video: 'rosa.webm', texto: .55, corrido: true, varios: 'variosRosas' },
  regalo:     { video: 'regalo.webm', sonido: 'regalo.mp3', texto: 1.12 },
  suscriptor: { video: 'sub.webm', sonido: 'sub.mp3', texto: 1.05 },
};
const $ = (s) => document.querySelector(s);
const limpio = (s) => String(s || '').toLowerCase().trim();
const videos = {}, sonidos = {};
for (const [tipo, a] of Object.entries(ALERTAS)) {
  const v = document.createElement('video');
  v.src = a.video;
  $('#dibujo').append(v); videos[tipo] = v;
  if (a.sonido) sonidos[tipo] = new Audio(a.sonido);
}
const REGALOS = { 5655: 'rosa', rose: 'rosa' };
const cola = [];
let ocupado = false;
function entra(tipo, datos) {
  const cantidad = Number(datos.repeatCount) || 1;
  const frase = (TEXTOS[cantidad > 1 && TEXTOS[tipo + 's'] ? tipo + 's' : tipo] || '').replace('{regalo}', datos.giftName || 'un regalo').replace('{cantidad}', cantidad);
  cola.push({ tipo, nombre: datos.uniqueId || 'Alguien', frase });
  if (!ocupado) sigue();
}
const regalo = (d) => entra(REGALOS[d.giftId] || REGALOS[limpio(d.giftName)] || 'regalo', d);
function sigue() {
  const a = cola.shift();
  ocupado = !!a;
  if (!a) return;
  const iguales = ALERTAS[a.tipo].varios ? cola.filter((x) => x.tipo === a.tipo) : [];
  if (iguales.length >= 2) {
    for (const x of iguales) cola.splice(cola.indexOf(x), 1);
    a.nombre = `${a.nombre} y ${iguales.length} más`; a.frase = TEXTOS[ALERTAS[a.tipo].varios];
  }
  muestra(a);
}
function muestra({ tipo, nombre, frase }) {
  const a = ALERTAS[tipo], v = videos[tipo], caja = document.createElement('div');
  caja.className = 'texto';
  for (const [clase, t] of [['nombre', nombre], ['frase', frase]]) { const d = document.createElement('div'); d.className = clase; d.textContent = t; caja.append(d); }
  let fin = false, arranco = false;
  const arranca = () => {
    if (arranco) return; arranco = true;
    $('#escena').append(caja);
    if (sonidos[tipo]) { sonidos[tipo].volume = Math.max(0, Math.min(1, TEXTOS.volumen)); sonidos[tipo].play(); }
  };
  const termina = () => {
    if (fin) return; fin = true;
    caja.remove();
    requestAnimationFrame(() => { v.pause(); setTimeout(sigue, 350); });
  };
  v.onended = termina;
  v.play();
  setTimeout(arranca, 700);
  setTimeout(termina, 6500);
}
const socket = io(STREAMSYNC, { reconnectionDelayMax: 3000 });
socket.on('follow', (d) => entra('seguidor', d));
socket.on('subscribe', (d) => entra('suscriptor', d));
socket.on('gift', regalo);
