import {
  connectToTikTok,
  disconnectFromTikTok,
  getConnectionStatus,
  getTikTokSettings,
  updateTikTokSettings,
} from '../controllers/tiktokController.js';
import { connectToKick, disconnectFromKick } from '../controllers/kickController.js';
import { getConfig, updateConfig, updateGoals, loadConfig } from '../config/alertConfig.js';
import { getAllStats, getTopDonors, getTopChatters, getSessionSummary } from '../services/statsTracker.js';
import { initEngine, startSpotifyBroadcast, emitPreviewAlert } from '../services/eventEngine.js';
import { getSpotifyStatus, getCurrentTrack } from '../services/spotifyService.js';
import { getWebhookHistory, getWebhookEmitter, sendTestWebhook } from '../services/webhookService.js';
import {
  getMinecraftStatus,
  validateMinecraftConfig,
  startMinecraftServer,
  stopMinecraftServer,
  sendMinecraftCommand,
  getMinecraftEmitter,
  getSuggestedMinecraftPaths,
  checkJavaPath,
} from '../services/minecraftServerService.js';
import { initAvatarBattle, controlBattle } from '../services/avatarBattleService.js';
import { initMinecraftActions } from '../services/minecraftActionsService.js';
import { initAlertMedia, emitAlertPreview } from '../services/alertMediaService.js';
import { initEntrances, emitEntrancePreview } from '../services/entranceService.js';
import { initGameActions } from '../services/gameActionsService.js';
import { getNotices, onNotice } from '../config/storage.js';
import { canCommand, isLocalFileOrigin, NO_PERMISSION } from '../services/access.js';
import { getPreparar, openPrograms, updatePrograms, noteAlertPage } from '../services/preparar.js';
import { getLivesDir } from '../services/liveRecorder.js';
import { listLives, getLive, updateLiveNote, exportLivesCsv } from '../services/misLives.js';
import { getMomentos, exportMomentosCsv } from '../services/mejoresMomentos.js';
import { setRecordingsFolder } from '../services/grabaciones.js';
import { getChatUnido, updateChatUnido } from '../services/chatUnido.js';
import { recortar, recortarTodos, listRecortes, cancelarRecorte, getAjustesRecorte, updateAjustesRecorte, fotograma } from '../services/recortes.js';
import { onStickerLibraryChange, countNewWithoutSound } from '../services/stickerLibrary.js';
import { simulate, stopSimulation, getSimulationStatus } from '../services/simulator.js';
import { initRemoteButtons, buttonsInfo, changeButtonsKey, getAlertControlState, runAction } from '../services/remoteButtons.js';
import { initMyAlerts, importMyAlerts, getMyAlertsState, updateMyAlertsConfig, getMyAlertsConfig } from '../services/myAlerts.js';

// Lo que puede pedir una conexión que solo escucha (overlays, Streamlabs...):
// consultas que no cambian nada.
const isReadOnly = (event) => /^get[A-Z]/.test(event);
// Cambios de ajustes: al terminar bien, el panel ve «Guardado».
const isSave = (event) => /^update[A-Z]/.test(event);

function emitConfig(io, config) {
  io.emit('alertConfig', config);
  io.of('/overlay').emit('config', config);
}

function resolveCallback(arg1, arg2) {
  if (typeof arg1 === 'function') {
    return { payload: undefined, callback: arg1 };
  }

  return {
    payload: arg1,
    callback: typeof arg2 === 'function' ? arg2 : null,
  };
}

export default function socketHandler(io) {
  initEngine(io);
  initAvatarBattle(io);
  initMinecraftActions(io);
  initAlertMedia(io);
  initEntrances(io);
  initGameActions(io);
  initRemoteButtons(io);
  initMyAlerts(io);
  loadConfig();
  startSpotifyBroadcast();

  // Avisos para la pantalla (archivo recuperado, no se pudo guardar...).
  onNotice((notice) => io.emit('aviso', notice));
  // Biblioteca de stickers: cuántos nuevos sin sonido hay (para la pastilla del menú).
  onStickerLibraryChange((info) => io.emit('stickerLibrary', info));

  const webhookEmitter = getWebhookEmitter();
  webhookEmitter.on('delivery', (entry) => {
    io.emit('webhookDelivery', entry);
  });

  const minecraftEmitter = getMinecraftEmitter();
  minecraftEmitter.on('status', (status) => {
    io.emit('minecraftStatus', status);
  });
  minecraftEmitter.on('log', (entry) => {
    io.emit('minecraftLog', entry);
  });

  setInterval(() => {
    const donors = getTopDonors(5);
    const chatters = getTopChatters(5);
    io.emit('topDonorsUpdate', donors);
    io.of('/overlay').emit('topDonorsUpdate', donors);
    io.emit('topChattersUpdate', chatters);
  }, 5000).unref?.(); // al cerrar el servidor, esto no debe dejar la app abierta

  io.of('/overlay').on('connection', (socket) => {
    console.log('Overlay client connected:', socket.id);
    socket.emit('config', getConfig());
    // ¿Alertas en pausa? (botón del celular / Stream Deck)
    socket.emit('alertControl', getAlertControlState());
    // Para «Preparar directo»: qué páginas están abiertas.
    noteAlertPage(socket, 'overlay');

    socket.on('disconnect', () => {
      console.log('Overlay client disconnected:', socket.id);
    });
  });

  io.on('connection', (socket) => {
    console.log('Dashboard client connected:', socket.id);

    // ¿Puede mandar? Con la clave de la app, o si viene de las páginas del
    // propio servidor. Si no, solo escucha.
    const canSend = canCommand({
      origin: socket.handshake.headers.origin,
      key: socket.handshake.auth?.key,
    });
    let warned = false;
    // Una página abierta desde un archivo (como tu página de alertas antes de
    // «Mis alertas»): cuenta para «Preparar directo».
    if (!canSend && isLocalFileOrigin(socket.handshake.headers.origin)) noteAlertPage(socket, 'archivo');

    // Todas las órdenes del panel pasan por aquí: si una falla (por ejemplo, no
    // se pudo guardar un ajuste), el servidor no se cae y el panel recibe el
    // motivo en pantalla.
    const on = (event, handler) => {
      socket.on(event, async (...args) => {
        if (!canSend && !isReadOnly(event)) {
          const callback = args[args.length - 1];
          if (typeof callback === 'function') callback({ ok: false, error: NO_PERMISSION });
          if (!warned) {
            warned = true;
            console.warn(`🔒 "${event}" rechazado: conexión sin clave (solo puede ver)`);
          }
          return;
        }
        try {
          await handler(...args);
          if (isSave(event)) {
            socket.emit('aviso', { id: 'ok:Guardado', level: 'ok', message: 'Guardado', at: Date.now() });
          }
        } catch (err) {
          const message = err?.message || String(err);
          console.error(`❌ ${event}: ${message}`);
          const callback = args[args.length - 1];
          if (typeof callback === 'function') callback({ ok: false, error: message });
          socket.emit('aviso', { id: `error_${Date.now()}`, level: 'error', message, at: Date.now() });
        }
      });
    };

    // Avisos recientes (datos recuperados, migraciones...) para el panel que
    // se acaba de abrir.
    socket.emit('avisos', getNotices().filter((n) => Date.now() - n.at < 30 * 60 * 1000));
    socket.emit('minecraftStatus', getMinecraftStatus());
    socket.emit('stickerLibrary', { nuevosSinSonido: countNewWithoutSound() });
    socket.emit('alertControl', getAlertControlState());
    socket.emit('misAlertasConfig', getMyAlertsConfig());
    // Estado actual de la conexión (si el panel se abre con el LIVE ya
    // conectado o esperando, lo ve al instante).
    socket.emit('status', getConnectionStatus());

    on('connectToTikTok', async (username) => {
      await connectToTikTok(username, io);
    });

    // Desconectar no borra los números: si vuelves al mismo LIVE, siguen.
    on('disconnectFromTikTok', () => {
      disconnectFromTikTok();
    });

    // Usuario guardado y "Conectar sola".
    on('getTikTokSettings', (callback) => {
      if (typeof callback === 'function') callback(getTikTokSettings());
    });

    on('updateTikTokSettings', (data, callback) => {
      const settings = updateTikTokSettings(data);
      if (typeof callback === 'function') callback({ ok: true, settings });
    });

    // Kick es independiente de TikTok: se pueden tener las dos a la vez y sus
    // eventos entran por el mismo motor.
    on('connectToKick', async (channel) => {
      await connectToKick(channel, io);
    });

    on('disconnectFromKick', () => {
      disconnectFromKick(io);
    });

    on('getAlertConfig', (callback) => {
      const config = getConfig();
      if (typeof callback === 'function') callback(config);
      else socket.emit('alertConfig', config);
    });

    on('updateAlertConfig', (data) => {
      const { section, config } = data;
      const updated = updateConfig(section, config);
      emitConfig(io, updated);
    });

    on('updateAlerts', (alertsConfig) => {
      const updated = updateConfig('alerts', alertsConfig);
      emitConfig(io, updated);
    });

    on('updateTTS', (ttsConfig) => {
      const updated = updateConfig('tts', ttsConfig);
      io.emit('alertConfig', updated);
    });

    // Permisos de los comandos de música del chat (!pedir, !play, !skip, !song).
    on('getMusicCommands', (callback) => {
      const musicCommands = getConfig().musicCommands;
      if (typeof callback === 'function') callback(musicCommands);
      else socket.emit('musicCommands', musicCommands);
    });

    on('updateMusicCommands', (musicCommands, callback) => {
      const updated = updateConfig('musicCommands', musicCommands);
      io.emit('musicCommands', updated.musicCommands);
      if (typeof callback === 'function') callback(updated.musicCommands);
    });

    on('updateGoals', (goalsConfig) => {
      const updated = updateGoals(goalsConfig);
      emitConfig(io, updated);
    });

    on('updateOverlayConfig', (overlayConfig) => {
      const updated = updateConfig('overlay', overlayConfig);
      emitConfig(io, updated);
    });

    on('previewAlert', (eventType, callback) => {
      try {
        const preview = emitPreviewAlert(eventType);
        if (typeof callback === 'function') {
          callback({ ok: true, preview });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: error.message });
        }
      }
    });

    // Simulador: eventos de prueba (prueba: true, no cuentan en estadísticas).
    // Si algo falla, el panel ve el motivo (lo maneja on()).
    on('simulate', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const { kind, ...options } = payload && typeof payload === 'object' ? payload : { kind: payload };
      const result = simulate(kind, io, options);
      if (callback) callback({ ok: true, ...result });
    });

    // Botones para el celular / Stream Deck: la clave y las direcciones. Solo
    // el panel (no empieza con «get», así que pide la clave del panel).
    on('verBotones', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      if (callback) callback({ ok: true, ...buttonsInfo(socket.handshake.headers.host) });
    });

    on('cambiarClaveBotones', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      changeButtonsKey();
      if (callback) callback({ ok: true, ...buttonsInfo(socket.handshake.headers.host) });
    });

    // Saltar / pausar / seguir desde el panel (lo mismo que los botones).
    on('controlAlertas', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const accion = payload?.accion;
      if (!['saltar', 'pausar', 'seguir'].includes(accion)) throw new Error('Esa orden no existe.');
      const res =
        accion === 'saltar' ? runAction('saltar-alerta') : runAction('pausar-alertas', { estado: accion });
      if (callback) callback({ ok: res.status === 200, mensaje: res.text, pausadas: getAlertControlState().pausadas });
    });

    // La página de «Mis alertas» se presenta al conectarse (su script de
    // StreamSync) y recibe los ajustes de ahora.
    on('getMisAlertasConfig', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      noteAlertPage(socket, 'mis-alertas', typeof payload?.pagina === 'string' ? payload.pagina : null);
      if (callback) callback(getMyAlertsConfig());
    });

    // «Preparar directo»: revisar todo y abrir los programas. Solo el panel.
    on('verPreparar', async (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const result = await getPreparar(socket.handshake.headers.host);
      if (callback) callback(result);
    });

    on('abrirProgramas', async (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const result = await openPrograms();
      if (callback) callback(result);
    });

    on('updateProgramas', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = updatePrograms(payload || {});
      if (callback) callback(result);
    });

    // «Mis alertas»: ver, importar la carpeta y cambiar frases/volumen/encendido.
    on('getMisAlertas', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      if (callback) callback(getMyAlertsState(socket.handshake.headers.host));
    });

    on('importarMisAlertas', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const carpeta = typeof payload === 'string' ? payload : payload?.carpeta;
      const result = await importMyAlerts(carpeta);
      if (callback) callback({ ok: true, ...result, ...getMyAlertsState(socket.handshake.headers.host) });
    });

    on('updateMisAlertas', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const config = updateMyAlertsConfig(payload || {});
      if (callback) callback({ ok: true, config });
    });

    on('stopSimulation', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const stopped = stopSimulation();
      if (callback) callback({ ok: true, stopped });
    });

    on('getSimulationStatus', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      if (callback) callback(getSimulationStatus());
    });

    // Vista previa de las alertas visuales (imagen/GIF + sonido + texto).
    on('previewAlertMedia', (eventType, callback) => {
      try {
        const preview = emitAlertPreview(typeof eventType === 'string' ? eventType : 'gift');
        if (typeof callback === 'function') callback({ ok: true, preview });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    // Vista previa de una entrada de superfan (video + música por usuario).
    on('previewEntrance', (key, callback) => {
      try {
        const preview = emitEntrancePreview(typeof key === 'string' ? key : '*subscriber');
        if (typeof callback === 'function') callback({ ok: true, preview });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    on('battleControl', (action, callback) => {
      try {
        controlBattle(typeof action === 'string' ? action : 'reset');
        if (typeof callback === 'function') callback({ ok: true });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    // VS Battle (overlay de marcador): reinicia el conteo en todos los overlays.
    on('vsBattleControl', (action, callback) => {
      try {
        const act = typeof action === 'string' ? action : 'reset';
        io.emit('vsBattle:control', { action: act });
        io.of('/overlay').emit('vsBattle:control', { action: act });
        if (typeof callback === 'function') callback({ ok: true });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    // VS Battle: marcador de rondas ganadas ("Win a / b"). Ajuste manual.
    // Payload admitido: { side:'A'|'B', delta:+1|-1 } · { a, b } (absoluto) · { reset:true }.
    on('vsBattleWins', (payload, callback) => {
      try {
        const cur = getConfig().vsBattle?.wins || { a: 0, b: 0 };
        let a = Number(cur.a) || 0;
        let b = Number(cur.b) || 0;
        const p = payload && typeof payload === 'object' ? payload : {};
        if (p.reset) {
          a = 0; b = 0;
        } else if (p.side === 'A' || p.side === 'B') {
          const delta = Number(p.delta) || 0;
          if (p.side === 'A') a = Math.max(0, a + delta);
          else b = Math.max(0, b + delta);
        } else {
          if (p.a != null) a = Math.max(0, Number(p.a) || 0);
          if (p.b != null) b = Math.max(0, Number(p.b) || 0);
        }
        const updated = updateConfig('vsBattle', { wins: { a, b } });
        const wins = updated.vsBattle.wins;
        io.emit('vsBattle:wins', wins);
        io.of('/overlay').emit('vsBattle:wins', wins);
        if (typeof callback === 'function') callback({ ok: true, wins });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    on('updateWebhooks', (webhooksConfig) => {
      const updated = updateConfig('webhooks', webhooksConfig);
      io.emit('alertConfig', updated);
      socket.emit('webhookHistory', getWebhookHistory());
    });

    on('getWebhookHistory', (callback) => {
      const history = getWebhookHistory();
      if (typeof callback === 'function') callback(history);
      else socket.emit('webhookHistory', history);
    });

    on('testWebhook', async (webhookId, callback) => {
      try {
        const result = await sendTestWebhook(webhookId);
        if (typeof callback === 'function') {
          callback({ ok: true, result });
        } else {
          socket.emit('webhookTestResult', { ok: true, result });
        }
      } catch (error) {
        if (typeof callback === 'function') {
          callback({ ok: false, error: error.message });
        } else {
          socket.emit('webhookTestResult', { ok: false, error: error.message });
        }
      }
    });

    on('getStats', (callback) => {
      const stats = getAllStats();
      if (typeof callback === 'function') callback(stats);
      else socket.emit('stats', stats);
    });

    on('getTopDonors', (callback) => {
      const donors = getTopDonors(10);
      if (typeof callback === 'function') callback(donors);
      else socket.emit('topDonors', donors);
    });

    on('getTopChatters', (callback) => {
      const chatters = getTopChatters(10);
      if (typeof callback === 'function') callback(chatters);
      else socket.emit('topChatters', chatters);
    });

    on('getSessionSummary', (callback) => {
      const summary = getSessionSummary();
      if (typeof callback === 'function') callback(summary);
      else socket.emit('sessionSummary', summary);
    });

    // Dónde quedan guardados los LIVE (para el panel abierto en el navegador,
    // que no puede abrir carpetas de Windows por su cuenta).
    on('getLivesFolder', (callback) => {
      if (typeof callback === 'function') callback({ path: getLivesDir() });
    });

    // «Mis LIVE»: la lista, un LIVE con sus minutos, su etiqueta/nota y la
    // tabla para Excel. Solo el panel (con clave).
    on('verMisLives', async (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const result = await listLives();
      if (callback) callback(result);
    });

    on('verLive', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = await getLive(typeof payload === 'string' ? payload : payload?.id);
      if (callback) callback(result);
    });

    on('updateNotaLive', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = updateLiveNote(payload?.id, { etiqueta: payload?.etiqueta, nota: payload?.nota });
      if (callback) callback(result);
    });

    on('exportarMisLives', async (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const result = await exportLivesCsv();
      if (callback) callback(result);
    });

    // Mejores momentos de un LIVE, con el minuto de la grabación.
    on('verMomentos', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = await getMomentos(typeof payload === 'string' ? payload : payload?.id);
      if (callback) callback(result);
    });

    on('exportarMomentos', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = await exportMomentosCsv(typeof payload === 'string' ? payload : payload?.id);
      if (callback) callback(result);
    });

    on('updateCarpetaGrabaciones', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = setRecordingsFolder(typeof payload === 'string' ? payload : payload?.carpeta);
      if (callback) callback(result);
    });

    // «Recortes»: cortar momentos de la grabación (solo en tu PC).
    on('recortar', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = payload?.todos ? await recortarTodos(payload?.id) : await recortar(payload?.id, payload?.clave);
      if (callback) callback(result);
    });

    on('verRecortes', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      if (callback) callback({ ok: true, recortes: listRecortes(), ajustes: getAjustesRecorte() });
    });

    on('cancelarRecorte', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = cancelarRecorte(typeof payload === 'object' ? payload?.id : payload);
      if (callback) callback(result);
    });

    on('updateAjustesRecorte', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = updateAjustesRecorte(payload || {});
      if (callback) callback(result);
    });

    on('verFotograma', async (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      const result = await fotograma();
      if (callback) callback(result);
    });

    // «Chat unido»: el canal de Twitch que el panel lee (solo lectura).
    on('verChatUnido', (arg1, arg2) => {
      const { callback } = resolveCallback(arg1, arg2);
      if (callback) callback({ ok: true, ...getChatUnido() });
    });

    on('updateChatUnido', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const result = updateChatUnido(payload || {});
      if (callback) callback(result);
    });

    on('getSpotifyStatus', (callback) => {
      const status = getSpotifyStatus();
      if (typeof callback === 'function') callback(status);
      else socket.emit('spotifyStatus', status);
    });

    on('getSpotifyNowPlaying', async (callback) => {
      const track = await getCurrentTrack();
      if (typeof callback === 'function') callback(track || { isPlaying: false });
      else socket.emit('nowPlaying', track || { isPlaying: false });
    });

    on('getMinecraftStatus', (callback) => {
      const status = getMinecraftStatus();
      if (typeof callback === 'function') callback(status);
      else socket.emit('minecraftStatus', status);
    });

    on('getMinecraftSuggestedPaths', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      const version = typeof payload === 'string' ? payload : payload?.minecraftVersion;
      const paths = getSuggestedMinecraftPaths(version || '1.21');
      if (typeof callback === 'function') callback(paths);
    });

    on('validateMinecraftConfig', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);

      try {
        const result = await validateMinecraftConfig(payload || {});
        if (callback) {
          callback({ ok: true, result });
        } else {
          socket.emit('minecraftValidation', { ok: true, result });
        }
      } catch (error) {
        if (callback) {
          callback({ ok: false, error: error.message });
        } else {
          socket.emit('minecraftValidation', { ok: false, error: error.message });
        }
      }
    });

    on('updateMinecraftConfig', (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);
      if (payload?.javaPath !== undefined) payload.javaPath = checkJavaPath(payload.javaPath);
      const updated = updateConfig('minecraft', payload || {});
      const status = getMinecraftStatus();
      io.emit('alertConfig', updated);
      io.emit('minecraftStatus', status);

      if (callback) {
        callback({ ok: true, config: updated.minecraft, status });
      }
    });

    on('startMinecraftServer', async (arg1, arg2) => {
      const { payload, callback } = resolveCallback(arg1, arg2);

      try {
        if (payload && typeof payload === 'object' && Object.keys(payload).length > 0) {
          if (payload.javaPath !== undefined) payload.javaPath = checkJavaPath(payload.javaPath);
          updateConfig('minecraft', payload);
        }

        const status = await startMinecraftServer(payload || {});
        if (callback) callback({ ok: true, status });
      } catch (error) {
        if (callback) callback({ ok: false, error: error.message });
      }
    });

    on('stopMinecraftServer', async (callback) => {
      try {
        const status = await stopMinecraftServer();
        if (typeof callback === 'function') callback({ ok: true, status });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    on('sendMinecraftCommand', async (command, callback) => {
      try {
        const status = await sendMinecraftCommand(command);
        if (typeof callback === 'function') callback({ ok: true, status });
      } catch (error) {
        if (typeof callback === 'function') callback({ ok: false, error: error.message });
      }
    });

    socket.on('disconnect', () => {
      console.log('Dashboard client disconnected:', socket.id);
    });
  });
}
