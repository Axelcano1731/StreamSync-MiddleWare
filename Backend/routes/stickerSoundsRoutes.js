// routes/stickerSoundsRoutes.js
import express from 'express';
import {
  getStickerSounds,
  setStickerSound,
  updateStickerSound,
  deleteStickerSound,
} from '../services/stickerSoundService.js';
import { getAvailableGiftsList } from '../services/tiktokService.js';
import {
  getStickerLibrary,
  countNewWithoutSound,
  markStickersSeen,
  notifyStickerLibraryChange,
} from '../services/stickerLibrary.js';

const router = express.Router();

router.get('/', (_req, res) => {
  res.json(getStickerSounds());
});

// Lista completa de stickers/regalos disponibles de TikTok (con imágenes)
// para que el usuario los seleccione visualmente sin escribir el nombre.
router.get('/available-gifts', (_req, res) => {
  res.json(getAvailableGiftsList());
});

// Biblioteca: todos los stickers vistos en algún LIVE (con su imagen), para
// ponerles sonido aunque no esté en vivo.
router.get('/library', (_req, res) => {
  res.json({ stickers: getStickerLibrary(), nuevosSinSonido: countNewWithoutSound() });
});

// El panel abrió la lista: los stickers nuevos dejan de contar como nuevos.
router.post('/library/seen', (_req, res) => {
  markStickersSeen();
  res.json({ ok: true, nuevosSinSonido: countNewWithoutSound() });
});

router.post('/', (req, res) => {
  const { giftName, fileName, soundData, volume, giftImage, label, type, cooldownSec } = req.body;
  if (!giftName || !soundData) {
    return res.status(400).json({ error: 'giftName y soundData son requeridos' });
  }
  const updated = setStickerSound(giftName, {
    fileName: fileName || 'audio',
    soundData,
    volume: typeof volume === 'number' ? volume : 0.8,
    giftImage: giftImage || null,
    label: label || null,
    type: type || 'gift',
    enabled: true,
    cooldownSec: Number.isFinite(Number(cooldownSec)) ? Number(cooldownSec) : null,
  });
  notifyStickerLibraryChange(); // cambia la cuenta de «nuevos sin sonido»
  res.json(updated);
});

// Edición parcial: volumen, activar/desactivar, cooldown propio, etiqueta.
router.patch('/:giftName', (req, res) => {
  const giftName = decodeURIComponent(req.params.giftName);
  const { volume, enabled, cooldownSec, label } = req.body;
  const partial = {};
  if (volume !== undefined) partial.volume = Math.min(1, Math.max(0, Number(volume) || 0));
  if (enabled !== undefined) partial.enabled = !!enabled;
  if (cooldownSec !== undefined) {
    partial.cooldownSec =
      cooldownSec === null || cooldownSec === '' ? null : Math.max(0, Number(cooldownSec) || 0);
  }
  if (label !== undefined) partial.label = label;
  const updated = updateStickerSound(giftName, partial);
  res.json(updated);
});

router.delete('/:giftName', (req, res) => {
  const giftName = decodeURIComponent(req.params.giftName);
  const updated = deleteStickerSound(giftName);
  notifyStickerLibraryChange();
  res.json(updated);
});

export default router;
