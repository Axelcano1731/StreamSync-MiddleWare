// Lectura de los datos de TikTok en las dos formas (2.1 y 2.6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  numero,
  usuarioDe,
  comentarioDe,
  likesDe,
  likesTotalesDe,
  espectadoresDe,
  primeraImagen,
  detalleDelRegalo,
  giftIdDe,
} from '../services/tiktokCampos.js';

test('usuario: uniqueId (2.1) o displayId (2.6)', () => {
  assert.equal(usuarioDe({ uniqueId: 'ana' }), 'ana');
  assert.equal(usuarioDe({ displayId: 'ana', id: '7100' }), 'ana');
  assert.equal(usuarioDe({ displayId: '' }), null);
  assert.equal(usuarioDe(undefined), null);
});

test('comentario: comment (2.1) o content (2.6)', () => {
  assert.equal(comentarioDe({ comment: 'hola' }), 'hola');
  assert.equal(comentarioDe({ content: 'hola' }), 'hola');
  assert.equal(comentarioDe({}), '');
});

test('likes y espectadores salen como número aunque lleguen como texto', () => {
  assert.equal(likesDe({ likeCount: 15 }), 15);
  assert.equal(likesDe({ count: 15, total: '900' }), 15);
  assert.equal(likesTotalesDe({ totalLikeCount: 900 }), 900);
  assert.equal(likesTotalesDe({ count: 15, total: '900' }), 900);
  assert.equal(likesTotalesDe({}), null);
  assert.equal(espectadoresDe({ viewerCount: 321 }), 321);
  assert.equal(espectadoresDe({ total: '321', totalUser: '4567' }), 321);
  assert.equal(espectadoresDe({}), 0);
  assert.equal(numero('abc'), null);
  assert.equal(numero(''), null);
});

test('imagen: url_list, urlList, url[], imageUrl o texto', () => {
  assert.equal(primeraImagen({ url_list: ['a'] }), 'a');
  assert.equal(primeraImagen({ urlList: ['b'] }), 'b');
  assert.equal(primeraImagen({ url: ['c'] }), 'c');
  assert.equal(primeraImagen({ imageUrl: 'd' }), 'd');
  assert.equal(primeraImagen('e'), 'e');
  assert.equal(primeraImagen({ urlList: [] }), null);
  assert.equal(primeraImagen(null), null);
});

test('regalo: giftDetails (2.1) o gift (2.6) dan lo mismo', () => {
  const de21 = detalleDelRegalo({ giftDetails: { giftName: 'Rose', diamondCount: 1, giftType: 1, combo: true, giftImage: { url_list: ['r'] } } });
  const de26 = detalleDelRegalo({ gift: { name: 'Rose', diamondCount: 1, type: 1, combo: true, image: { urlList: ['r'] } } });
  assert.deepEqual(de21, { name: 'Rose', diamondCount: 1, giftType: 1, combo: true, image: 'r' });
  assert.deepEqual(de26, de21);
  assert.equal(detalleDelRegalo({}), null);
});

test('id del regalo: número si es número; "0" es «sin id»', () => {
  assert.equal(giftIdDe({ giftId: 5655 }), 5655);
  assert.equal(giftIdDe({ giftId: '5655' }), 5655);
  assert.equal(giftIdDe({ giftId: '0', gift: { id: '11046' } }), 11046);
  assert.equal(giftIdDe({ giftId: 'regalo-x' }), 'regalo-x');
  assert.equal(giftIdDe({ giftId: '99999999999999999999' }), '99999999999999999999');
  assert.equal(giftIdDe({}), null);
});
