// routes/controlRoutes.js
//
// Botones para el celular / Stream Deck (ver services/remoteButtons.js).
// Se usan con GET (es lo que manda el Stream Deck al abrir una dirección).
// Responde con un texto corto en español; sin la clave correcta no hace nada.
import express from 'express';
import { isButtonsKey, runAction } from '../services/remoteButtons.js';

const router = express.Router();

router.get('/:accion', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.type('text/plain; charset=utf-8');
  if (!isButtonsKey(req.query.clave)) {
    res.status(403).send('Clave incorrecta o vacía. Copia la dirección desde StreamSync → Botones.');
    return;
  }
  const { status, text } = runAction(req.params.accion, req.query);
  res.status(status).send(text);
});

export default router;
