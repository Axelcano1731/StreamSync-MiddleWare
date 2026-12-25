// services/ttsText.js
//
// Prepara el texto que lee la voz:
//   - quita los enlaces (no se leen letra por letra),
//   - acorta las risas y signos repetidos («jajajajaja» -> «jajaja»),
//   - recorta los mensajes largos sin partir palabras,
//   - revisa insultos con una lista inicial en español (ajustable).
//
// La lista en español solo calla la VOZ. Las «palabras bloqueadas» que tú
// escribes en el panel siguen funcionando como antes (también si van dentro
// de otra palabra) y siguen frenando el comentario entero.

// Lista inicial. Se compara sin mayúsculas ni acentos y deshaciendo trucos
// como «p3nd3jo» o «putaaaa».
//   SPANISH_BLOCKED: solo la palabra sola (así «culo» no bloquea «vehículo»
//   ni «putas» bloquea «disputas»).
//   SPANISH_BLOCKED_GLUED: también pegada a otra («elpendejo»,
//   «pendejo123», «mierdota»). Solo palabras que no forman parte de palabras
//   normales (revisado contra un diccionario de 636.000 palabras).
// No incluye muletillas muy comunes y casi siempre inofensivas, como «marica»
// o «qué chimba», ni palabras con otro sentido normal («perra», «capullo»,
// «retrasado»): si las quieres bloquear, agrégalas en el panel.
export const SPANISH_BLOCKED_GLUED = [
  'hijueputa', 'hijoeputa', 'hijodeputa', 'putamadre', 'malparido', 'malparida', 'gonorrea', 'pendejo', 'pendeja',
  'cabron', 'cabrona', 'mierda', 'gilipollas', 'mamaguevo', 'mamahuevo', 'mamaverga', 'carechimba', 'careverga',
  'maricon', 'sidoso', 'mongolico', 'mongolica', 'porno', 'chingada', 'chingado', 'joder', 'jodido', 'jodida',
  'suicidate', 'fuck', 'bitch', 'nigga', 'nigger', 'faggot', 'pussy',
];

export const SPANISH_BLOCKED = [
  ...SPANISH_BLOCKED_GLUED,
  // insultos
  'puta', 'puto', 'putas', 'putos', 'putita', 'putito', 'hijueputas', 'hpta', 'malparidos', 'pendejos', 'pendejas',
  'cabrones', 'chingar', 'chinga', 'chingadera', 'verga', 'vergas', 'mierdas', 'comemierda', 'culo', 'culos',
  'culero', 'culera', 'culeros', 'culeras', 'coño', 'polla', 'pollas', 'zorra', 'zorras', 'pajero', 'pajera',
  'maricones', 'marikon', 'joto', 'sidosos',
  // sexual
  'pornografia', 'xxx', 'sexo', 'pene', 'penes', 'vagina', 'vaginas', 'tetas', 'chupamela', 'violar', 'violador',
  'violacion',
  // hacerse daño
  'matate', 'muerete',
  // inglés que suele aparecer
  'fucking', 'shit', 'dick', 'porn',
];

export const SPANISH_BLOCKED_PHRASES = [
  'hijo de puta', 'hija de puta', 'hijo de perra', 'hija de perra', 'puta madre', 'chinga tu madre', 'come mierda',
  'heil hitler', 'sieg heil',
];

// Palabras normales que contienen una de la lista pegada.
const ALLOWED = new Set(['repanchingado', 'repanchingada', 'repanchingados', 'repanchingadas']);

const LEET = { 4: 'a', '@': 'a', 3: 'e', 1: 'i', 0: 'o', 5: 's', $: 's', 7: 't' };

// Minúsculas, sin acentos (menos la ñ: «coño» no es «cono») y sin trucos.
// Un número o símbolo cuenta como letra solo pegado a letras («p3nd3jo»,
// «put4»); la @ solo después de una letra (al principio es una mención).
export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/ñ/g, '\u0001')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\u0001/g, 'ñ')
    .replace(/(?<=[a-zñ])[4@310$57]|[4310$57](?=[a-zñ])/g, (c) => LEET[c] || c);
}

const words = (text) => normalize(text).split(/[^a-zñ]+/).filter(Boolean);

// «putaaaa» -> «puta»; «perrrra» -> «perra».
const variants = (w) => [w, w.replace(/(.)\1{2,}/g, '$1$1'), w.replace(/(.)\1+/g, '$1')];

const BLOCKED = new Set(SPANISH_BLOCKED.map(normalize));
const LONG_BLOCKED = SPANISH_BLOCKED_GLUED.map(normalize);
const PHRASES = SPANISH_BLOCKED_PHRASES.map((p) => ` ${normalize(p)} `);

function matchesWord(token) {
  if (ALLOWED.has(token)) return false;
  for (const v of variants(token)) {
    if (BLOCKED.has(v)) return true;
    if (LONG_BLOCKED.some((w) => v.startsWith(w) || v.endsWith(w))) return true;
  }
  return false;
}

// ¿Trae algo de la lista en español?
export function hasSpanishBlocked(text) {
  const tokens = words(text);
  if (tokens.some(matchesWord)) return true;
  const joined = ` ${tokens.join(' ')} `;
  return PHRASES.some((p) => joined.includes(p));
}

// ¿Trae alguna de tus palabras? (como antes: también dentro de otra palabra,
// ahora además sin importar acentos ni mayúsculas).
export function hasOwnBlocked(text, blockedWords = []) {
  if (!text || !Array.isArray(blockedWords) || blockedWords.length === 0) return false;
  const clean = normalize(text);
  return blockedWords.some((w) => {
    const word = normalize(w).trim();
    return word && clean.includes(word);
  });
}

export function isBlocked(text, { blockedWords = [], useSpanishList = true } = {}) {
  return hasOwnBlocked(text, blockedWords) || (useSpanishList && hasSpanishBlocked(text));
}

// Enlaces: http(s)://..., www..., y direcciones como tiktok.com/@x o bit.ly/abc.
const LINK = /(?:https?:\/\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|ly|io|co|me|tv|gg|xyz|app|link|info|biz|es|mx|ar|cl|pe|us|uk|ru|site|online|store|shop|live|click|top)\b(?:\/\S*)?/gi;

export function removeLinks(text) {
  return String(text || '').replace(LINK, ' ').replace(/\s{2,}/g, ' ').trim();
}

// Risas y signos repetidos: como mucho tres veces.
export function shortenRepeats(text) {
  return String(text || '')
    .replace(/(\p{L}{2})\1{3,}/gu, '$1$1$1')
    .replace(/(.)\1{3,}/gu, '$1$1$1');
}

// Recorta en el último espacio antes del límite (sin «...», que se leería).
export function cutToLength(text, max) {
  const limit = Number(max) || 0;
  const value = String(text || '').trim();
  if (!limit || value.length <= limit) return value;
  const cut = value.slice(0, limit + 1);
  const space = cut.lastIndexOf(' ');
  return (space > limit * 0.5 ? cut.slice(0, space) : value.slice(0, limit)).replace(/[\s,;:.-]+$/, '');
}

// Limpia un comentario para leerlo. Devuelve '' si no queda nada que decir.
export function cleanForSpeech(text) {
  return shortenRepeats(removeLinks(text)).trim();
}
