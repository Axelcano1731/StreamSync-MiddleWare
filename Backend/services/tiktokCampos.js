// services/tiktokCampos.js
//
// Lee los datos que manda TikTok en cada evento del LIVE.
//
// tiktok-live-connector 2.6 entrega los datos con los nombres de TikTok, y la
// 2.1 usaba otros:
//
//   2.1                            2.6
//   user.uniqueId                  user.displayId
//   comment                        content
//   likeCount, totalLikeCount      count, total (total como texto)
//   viewerCount                    total (como texto)
//   giftDetails.giftName...        gift.name...
//   giftId (número)                giftId (texto)
//   imagen: url, imageUrl          imagen: urlList
//
// Aquí se leen las dos formas, y los números salen siempre como número: un
// número en texto se pegaría en vez de sumarse ("10" + 5 = "105").

export function numero(valor) {
  if (valor == null || valor === '') return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

// El @ de la persona (el que se ve en tiktok.com/@...).
export function usuarioDe(user) {
  const id = user?.uniqueId || user?.displayId;
  return id ? String(id) : null;
}

// La persona de un mensaje, aunque no venga en data.user. En superFanJoin (un
// WebcastBarrageMessage) TikTok puede ponerla solo dentro del texto:
// content.pieces[].userValue.user (o en commonBarrageContent, o en
// common.displayText). Si tampoco está ahí, se busca en el resto del mensaje,
// de lo más cercano a lo más hondo y sin bajar demasiado.
// excepto: un @ que no cuenta (el streamer, que el texto también puede nombrar).
export function personaDelMensaje(data, { excepto } = {}) {
  const fuera = excepto ? String(excepto).toLowerCase() : null;
  const sirve = (u) => {
    const id = usuarioDe(u);
    return id && id.toLowerCase() !== fuera ? u : null;
  };
  if (sirve(data?.user)) return data.user;
  for (const texto of [data?.content, data?.commonBarrageContent, data?.common?.displayText]) {
    for (const pieza of Array.isArray(texto?.pieces) ? texto.pieces : []) {
      if (sirve(pieza?.userValue?.user)) return pieza.userValue.user;
    }
  }
  const pendientes = [[data, 0]];
  const vistos = new Set();
  while (pendientes.length && vistos.size < 500) {
    const [obj, nivel] = pendientes.shift();
    if (!obj || typeof obj !== 'object' || ArrayBuffer.isView(obj) || vistos.has(obj)) continue;
    vistos.add(obj);
    if (obj !== data && sirve(obj)) return obj;
    if (nivel >= 6) continue;
    for (const valor of Array.isArray(obj) ? obj : Object.values(obj)) {
      if (valor && typeof valor === 'object') pendientes.push([valor, nivel + 1]);
    }
  }
  return null;
}

export function comentarioDe(data) {
  return String(data?.comment ?? data?.content ?? '');
}

// Likes de este mensaje.
export function likesDe(data) {
  return numero(data?.likeCount ?? data?.count) ?? 0;
}

// Likes de todo el LIVE (null si no vino).
export function likesTotalesDe(data) {
  return numero(data?.totalLikeCount ?? data?.total);
}

export function espectadoresDe(data) {
  return numero(data?.viewerCount ?? data?.total) ?? 0;
}

// La primera dirección de una imagen, venga como venga.
export function primeraImagen(img) {
  if (!img) return null;
  if (typeof img === 'string') return img;
  const lista = img.url_list ?? img.urlList ?? img.mUrls ?? (Array.isArray(img.url) ? img.url : null);
  if (Array.isArray(lista) && lista[0]) return String(lista[0]);
  if (typeof img.url === 'string' && img.url) return img.url;
  if (typeof img.imageUrl === 'string' && img.imageUrl) return img.imageUrl;
  return null;
}

// Lo que el propio mensaje dice del regalo: la 2.1 lo traía en giftDetails
// (giftName, diamondCount, giftType, combo, giftImage) y la 2.6 en gift
// (name, diamondCount, type, combo, image). null si no trae nada.
export function detalleDelRegalo(data) {
  const d = data?.giftDetails;
  if (d && typeof d === 'object') {
    return {
      name: d.giftName ?? d.name ?? null,
      diamondCount: numero(d.diamondCount ?? d.diamond_count),
      giftType: d.giftType ?? d.type ?? null,
      combo: d.combo === true,
      image: primeraImagen(d.giftImage ?? d.image),
    };
  }
  const g = data?.gift;
  if (g && typeof g === 'object') {
    return {
      name: g.name ?? g.giftName ?? null,
      diamondCount: numero(g.diamondCount ?? g.diamond_count),
      giftType: g.type ?? g.giftType ?? null,
      combo: g.combo === true,
      image: primeraImagen(g.image ?? g.giftImage),
    };
  }
  return null;
}

// Id del regalo. La página de alertas siempre lo recibió como número: si es
// un número sale como número (la 2.6 lo manda como texto). "0" es «sin id».
export function giftIdDe(data) {
  const candidatos = [data?.giftId, data?.gift?.giftId, data?.gift?.id, data?.gift_key];
  for (const id of candidatos) {
    if (id == null || id === '' || id === 0 || id === '0') continue;
    const n = Number(id);
    return Number.isSafeInteger(n) ? n : String(id);
  }
  return null;
}
