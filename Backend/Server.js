import express from 'express';
import http from 'http';
import net from 'net';
import { Server } from 'socket.io';
import cors from 'cors';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import socketHandler from './socket/socketHandler.js';
import { startAutoConnect, disconnectFromTikTok } from './controllers/tiktokController.js';
import spotifyRoutes from './routes/spotifyRoutes.js';
import stickerSoundsRoutes from './routes/stickerSoundsRoutes.js';
import controlRoutes from './routes/controlRoutes.js';
import { getMyAlertsDir, textosScript, pageHtml } from './services/myAlerts.js';
import alertMediaRoutes from './routes/alertMediaRoutes.js';
import entranceRoutes from './routes/entranceRoutes.js';
import gameActionsRoutes from './routes/gameActionsRoutes.js';
import ttsRoutes from './routes/ttsRoutes.js';
import { processEvent } from './services/eventEngine.js';
import { controlBattle } from './services/avatarBattleService.js';
import { restoreSpotifySession } from './services/spotifyService.js';
import { configurePaths, getDataDir } from './config/paths.js';
import { importLegacyDataIfNeeded, legacyCandidates } from './config/legacyImport.js';
import { addNotice } from './config/storage.js';
import { mediaRoot } from './services/mediaStore.js';
import { preloadAlertMedia } from './services/alertMediaService.js';
import { preloadEntrances } from './services/entranceService.js';
import { preloadStickerSounds } from './services/stickerSoundService.js';
import { preloadStickerLibrary, flushStickerLibrary } from './services/stickerLibrary.js';
import {
  configureAccess,
  setAccessPort,
  isLoopbackAddress,
  isAllowedHost,
  canListen,
  canCommand,
  noteBlockedOrigin,
  NO_PERMISSION,
} from './services/access.js';
import { isPortAnswering, portBusyError } from './services/portCheck.js';
import { closeVoiceConnections } from './services/ttsService.js';

// La app de escritorio pregunta si hay un LIVE en curso: no ofrece reiniciar
// (para actualizarse) en pleno directo.
export { isLiveInProgress } from './controllers/tiktokController.js';

const warnBlocked = (origin) => noteBlockedOrigin(origin, (message) => addNotice('warn', message));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_PORT = Number(process.env.PORT || 3000);
let appInstance = null;
let ioInstance = null;
let httpServer = null;
let ipv6Forwarder = null;

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// Solo este equipo; leer cualquiera de este equipo; cambiar, con clave o
// desde las páginas del propio servidor (ver services/access.js).
function accessGuard(req, res, next) {
  if (!isLoopbackAddress(req.socket.remoteAddress) || !isAllowedHost(req.headers.host)) {
    res.status(403).type('text/plain; charset=utf-8')
      .send('StreamSync solo responde en este equipo: usa http://localhost:3000 o http://127.0.0.1:3000.');
    return;
  }
  const origin = req.headers.origin;
  if (origin && !canListen(origin)) {
    warnBlocked(origin);
    res.status(403).json({ error: 'Esta página no puede usar StreamSync.' });
    return;
  }
  if (!SAFE_METHODS.has(req.method) && !canCommand({ origin, key: req.get('x-streamsync-key') })) {
    res.status(403).json({ error: NO_PERMISSION });
    return;
  }
  next();
}

// cors() limitado: solo páginas de este equipo (y el panel instalado, que se
// abre desde un archivo y llega como "null").
const corsOptions = {
  origin(origin, callback) {
    callback(null, canListen(origin));
  },
  allowedHeaders: ['Content-Type', 'X-StreamSync-Key'],
};

function createApp({ testRoutes = false } = {}) {
  const app = express();

  app.use(accessGuard);
  app.use(cors(corsOptions));
  // Límite amplio: sonidos/imágenes/videos de alertas y videos de entrada se
  // envían como data URL base64, que supera con facilidad el límite por defecto
  // de 100 KB. base64 infla el tamaño ~33%, y los videos de entrada suelen pesar
  // más que una imagen de alerta, por eso 100 MB (permite archivos de ~75 MB).
  app.use(express.json({ limit: '100mb' }));

  // Sin cache en overlays y juegos: el navegador de TikTok LIVE Studio se queda
  // con la copia vieja del CSS/JS y los cambios no se ven hasta reiniciarlo
  // entero. Son ficheros locales y diminutos, asi que no cachear no cuesta nada.
  const sinCache = {
    setHeaders(res) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    },
  };

  app.use('/overlay', express.static(path.join(__dirname, 'overlay'), sinCache));
  // Imágenes, videos y sonidos de alertas, entradas y stickers. El nombre de
  // cada archivo es la huella de su contenido: si cambia, cambia la dirección,
  // así que se pueden guardar en caché sin miedo a ver uno viejo.
  app.use('/media', express.static(mediaRoot(), { maxAge: '365d', immutable: true, index: false }));
  app.use('/sounds', express.static(path.join(__dirname, 'sounds')));
  app.use('/games', express.static(path.join(__dirname, '..', 'games'), sinCache));

  // «Mis alertas»: tu página de alertas, servida tal cual desde
  // <datos>/mis-alertas/. textos.js sale de los ajustes del panel y cada
  // página lleva el script de StreamSync (ver services/myAlerts.js).
  app.use('/mis-alertas/_streamsync', express.static(path.join(__dirname, 'overlay', 'mis-alertas'), sinCache));
  app.get('/mis-alertas/textos.js', (_req, res) => {
    sinCache.setHeaders(res);
    res.type('application/javascript; charset=utf-8').send(textosScript());
  });
  app.get('/mis-alertas/:pagina', (req, res, next) => {
    if (!/\.html?$/i.test(req.params.pagina)) return next();
    const html = pageHtml(req.params.pagina);
    sinCache.setHeaders(res);
    if (html == null) {
      res.status(404).type('text/plain; charset=utf-8')
        .send('Todavía no hay alertas aquí. En StreamSync, abre «Mis alertas» e importa la carpeta de tu página.');
      return;
    }
    res.type('text/html; charset=utf-8').send(html);
  });
  app.use('/mis-alertas', (req, res, next) => express.static(getMyAlertsDir(), { ...sinCache, index: false })(req, res, next));

  app.use('/api/spotify', spotifyRoutes);
  app.use('/api/sticker-sounds', stickerSoundsRoutes);
  app.use('/api/alert-media', alertMediaRoutes);
  app.use('/api/entrances', entranceRoutes);
  app.use('/api/game-actions', gameActionsRoutes);
  app.use('/api/tts', ttsRoutes);
  // Botones para el celular / Stream Deck (con su propia clave).
  app.use('/control', controlRoutes);

  // Si algo falla al guardar, el panel recibe el motivo real en español (y no
  // una página de error que no sabe mostrar).
  // eslint-disable-next-line no-unused-vars
  app.use('/api', (err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    const error = err.type === 'entity.too.large'
      ? 'El archivo es demasiado grande (máximo 75 MB).'
      : err.message || 'Error desconocido';
    console.error(`❌ ${req.method} ${req.originalUrl}: ${error}`);
    res.status(status).json({ error });
  });

  // Rutas de prueba locales (simular eventos sin live). Solo en desarrollo:
  // la versión instalada no las tiene.
  if (testRoutes) {
    app.get('/test/gift', (req, res) => {
      const diamonds = parseInt(req.query.d || '5', 10);
      const eventData = {
        uniqueId: req.query.u || 'tester',
        giftName: req.query.name || 'rose',
        repeatCount: Math.max(1, parseInt(req.query.c || '1', 10) || 1),
        diamondCount: Number.isFinite(diamonds) ? diamonds : 5,
        giftImage: null,
        profilePic: null,
        giftId: req.query.id || null,
        giftType: 0,
        repeatEnd: 1,
      };
      if (ioInstance) ioInstance.emit('gift', eventData);
      processEvent('gift', eventData);
      res.json({ ok: true, simulated: eventData });
    });

    // Simula un comentario de chat (para probar comandos como !pedir sin chat real).
    // /test/chat?u=usuario&c=!pedir%20bad%20bunny&mod=1&sub=1&fol=1&fan=3
    app.get('/test/chat', (req, res) => {
      const eventData = {
        uniqueId: req.query.u || 'tester',
        comment: req.query.c || '',
        profilePic: null,
        stickers: [],
        isModerator: req.query.mod === '1',
        isSubscriber: req.query.sub === '1',
        isFollower: req.query.fol === '1',
        followRole: req.query.fol === '1' ? 1 : 0,
        topFanLevel: parseInt(req.query.fan || '0', 10) || 0,
        badges: [],
      };
      if (ioInstance) ioInstance.emit('chat', eventData);
      processEvent('chat', eventData);
      res.json({ ok: true, simulated: eventData });
    });

    app.get('/test/like', (req, res) => {
      const eventData = {
        uniqueId: req.query.u || 'tester',
        likeCount: Math.max(1, parseInt(req.query.c || '30', 10) || 1),
      };
      if (ioInstance) ioInstance.emit('like', eventData);
      processEvent('like', eventData);
      res.json({ ok: true, simulated: eventData });
    });

    app.get('/test/battle', (req, res) => {
      controlBattle(req.query.action || 'reset');
      res.json({ ok: true, action: req.query.action || 'reset' });
    });
  }

  return app;
}

// Opciones:
//   dataDir       carpeta de datos (por defecto %APPDATA%\StreamSync\datos)
//   legacyDirs    carpetas extra donde buscar datos de versiones anteriores
//   importLegacy  traer los datos anteriores la primera vez (por defecto sí,
//                 salvo en pruebas, que usan STREAMSYNC_DATA_DIR)
//   controlKey     clave para mandar órdenes (la crea la app al abrir)
//   testRoutes     rutas /test/... (solo en desarrollo)
//   trustDevOrigins  el panel de desarrollo (Vite, puerto 5173) puede mandar
export async function startBackendServer({
  port = DEFAULT_PORT,
  dataDir,
  legacyDirs = [],
  importLegacy = !process.env.STREAMSYNC_DATA_DIR,
  autoConnect = true,
  controlKey,
  testRoutes = process.env.NODE_ENV !== 'production',
  trustDevOrigins = process.env.NODE_ENV !== 'production',
} = {}) {
  if (httpServer) {
    return { app: appInstance, server: httpServer, io: ioInstance, port };
  }

  // Mismo puerto siempre (tus fuentes apuntan ahí): si alguien ya contesta en
  // él, se dice quién y no se cambia a otro puerto en silencio.
  if (port && ((await isPortAnswering(port, '127.0.0.1')) || (await isPortAnswering(port, '::1')))) {
    throw await portBusyError(port);
  }

  configurePaths({ dataDir });
  console.log(`📁 Datos de StreamSync en ${getDataDir()}`);
  if (importLegacy) {
    try {
      importLegacyDataIfNeeded(getDataDir(), legacyCandidates(legacyDirs));
    } catch (err) {
      addNotice('error', `No se pudieron traer los datos de la versión anterior: ${err.message}`);
    }
  }
  // Ajustes con media en memoria (y migración del formato antiguo, si hace
  // falta) ANTES de aceptar eventos: así el primer evento no espera.
  preloadAlertMedia();
  preloadEntrances();
  preloadStickerSounds();
  preloadStickerLibrary();

  configureAccess({ controlKey, trustDevOrigins });
  appInstance = createApp({ testRoutes });
  httpServer = http.createServer(appInstance);

  ioInstance = new Server(httpServer, {
    // Solo este equipo y páginas de este equipo. Quién puede MANDAR se decide
    // por conexión en socketHandler.
    allowRequest(req, callback) {
      const origin = req.headers.origin;
      const ok = isLoopbackAddress(req.socket.remoteAddress)
        && isAllowedHost(req.headers.host)
        && (!origin || canListen(origin));
      if (!ok && origin && !canListen(origin)) warnBlocked(origin);
      callback(ok ? null : 'Solo para este equipo', ok);
    },
    cors: {
      origin(origin, callback) {
        callback(null, canListen(origin));
      },
      methods: ['GET', 'POST'],
    },
  });

  socketHandler(ioInstance);

  // Recupera la sesión de Spotify guardada (no bloquea el arranque).
  restoreSpotifySession().catch(() => {});

  try {
    await new Promise((resolve, reject) => {
      const onError = (error) => {
        httpServer.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        httpServer.off('error', onError);
        resolve();
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      // Solo en este equipo (antes escuchaba en toda la red).
      httpServer.listen(port, '127.0.0.1');
    });
  } catch (error) {
    const failedIo = ioInstance;
    httpServer = null;
    ioInstance = null;
    appInstance = null;
    failedIo?.close();
    throw error.code === 'EADDRINUSE' ? await portBusyError(port) : error;
  }

  const currentPort = httpServer.address().port;
  setAccessPort(currentPort);
  ipv6Forwarder = await startIpv6Forwarder(currentPort);

  console.log(`🚀 StreamSync Backend corriendo en http://localhost:${currentPort}`);
  console.log(`🎨 Overlay disponible en http://localhost:${currentPort}/overlay`);
  console.log(`🎵 Spotify API en http://localhost:${currentPort}/api/spotify`);

  // "Conectar sola": con el usuario guardado, sin tocar nada.
  if (autoConnect) startAutoConnect(ioInstance);

  return { app: appInstance, server: httpServer, io: ioInstance, port: currentPort };
}

// "localhost" también puede ser ::1 (IPv6). Para que siga respondiendo ahí,
// sin abrirse a la red, se reenvía ::1 -> 127.0.0.1. Si el equipo no tiene
// IPv6 no pasa nada: los navegadores prueban 127.0.0.1.
function startIpv6Forwarder(port) {
  return new Promise((resolve) => {
    const forwarder = net.createServer((client) => {
      const upstream = net.connect(port, '127.0.0.1');
      client.pipe(upstream).pipe(client);
      const close = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', close);
      upstream.on('error', close);
    });
    forwarder.once('error', () => resolve(null));
    forwarder.listen(port, '::1', () => resolve(forwarder));
  });
}

export async function stopBackendServer() {
  if (!httpServer) {
    return;
  }

  ipv6Forwarder?.close();
  ipv6Forwarder = null;

  disconnectFromTikTok(); // también guarda el progreso del LIVE
  closeVoiceConnections();
  flushStickerLibrary();

  const serverToClose = httpServer;
  const ioToClose = ioInstance;

  httpServer = null;
  ioInstance = null;
  appInstance = null;

  await new Promise((resolve) => {
    ioToClose?.close(() => {
      serverToClose.close(() => resolve());
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  startBackendServer().catch((error) => {
    console.error('❌ No se pudo iniciar el backend:', error);
    process.exitCode = 1;
  });
}
