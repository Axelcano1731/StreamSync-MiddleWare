const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { createUpdateOffer, explicarErrorActualizacion } = require('./updateOffer');

let mainWindow = null;
let backendController = null;
let backendModule = null;
let updateInterval = null;
let stopUpdateOffer = () => {};
// Al cerrar: ¿se instala ya la actualización descargada? (no en pleno LIVE)
let decideInstallOnQuit = () => {};

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

// Clave para mandar órdenes al servidor. Se crea nueva cada vez que se abre la
// app y solo la recibe el panel: una página o programa sin ella puede ver
// (overlays), pero no cambiar nada. No se guarda en ningún lado.
const controlKey = crypto.randomBytes(24).toString('hex');

function getResourcePath(...segments) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, ...segments);
  }

  return path.join(__dirname, '..', ...segments);
}

// Carpeta de datos: %APPDATA%\StreamSync\datos. Es del usuario (siempre se
// puede escribir, aunque la app se instale para todos) y las actualizaciones
// no la borran. Es la misma en modo desarrollo y en la app instalada.
function getDataDir() {
  return path.join(app.getPath('appData'), 'StreamSync', 'datos');
}

async function startBackend() {
  const backendEntry = getResourcePath('Backend', 'Server.js');
  backendModule = backendModule || (await import(pathToFileURL(backendEntry).href));

  backendController = await backendModule.startBackendServer({
    port: 3000,
    dataDir: getDataDir(),
    // Donde las versiones 1.0.x guardaban los datos (dentro del programa).
    legacyDirs: [getResourcePath('Backend', 'data')],
    controlKey,
    // Rutas /test/... y el panel de desarrollo (Vite): solo sin instalar.
    testRoutes: !app.isPackaged,
    trustDevOrigins: !app.isPackaged,
  });
}

let backendStopped = false;
async function stopBackend() {
  if (backendStopped || !backendModule?.stopBackendServer) return;
  backendStopped = true;
  try {
    await backendModule.stopBackendServer();
  } catch (error) {
    console.error('❌ Error cerrando el backend:', error);
  }
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    autoHideMenuBar: true,
    title: 'StreamSync',
    backgroundColor: '#0f0f14',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Register 'ready-to-show' BEFORE loading content so the event is never missed.
  // Fallback timeout ensures the window shows even if the event somehow doesn't fire.
  const showTimeout = setTimeout(() => {
    if (mainWindow && !mainWindow.isVisible()) {
      console.warn('⚠️ ready-to-show timeout — forcing window visible');
      mainWindow.show();
    }
  }, 8000);

  mainWindow.once('ready-to-show', () => {
    clearTimeout(showTimeout);
    mainWindow?.show();
  });

  mainWindow.on('closed', () => {
    clearTimeout(showTimeout);
    mainWindow = null;
  });

  const actualPort = backendController?.port || 3000;

  if (isDev) {
    await mainWindow.loadURL(`http://localhost:5173?backendPort=${actualPort}&key=${controlKey}`);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    await mainWindow.loadFile(getResourcePath('frontend-dist', 'index.html'), {
      query: { backendPort: actualPort.toString(), key: controlKey }
    });
  }
}

// En qué van las actualizaciones. Se ve en Ajustes → «Actualizaciones» (antes
// los errores solo salían en la consola).
const estadoActualizacion = { version: app.getVersion(), estado: isDev ? 'solo-instalada' : 'inactivo' };
function avisarActualizacion(cambios) {
  Object.assign(estadoActualizacion, cambios, { hora: Date.now() });
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('actualizacion', { ...estadoActualizacion });
}
ipcMain.handle('estado-actualizacion', () => ({ ...estadoActualizacion }));

async function setupAutoUpdater() {
  if (isDev) {
    return;
  }

  // Dynamic import so electron-updater is loaded after app is ready.
  // electron-updater is CommonJS, so Node may expose its exports under `default`.
  let autoUpdater;
  try {
    const updaterModule = await import('electron-updater');
    autoUpdater = updaterModule.autoUpdater ?? updaterModule.default?.autoUpdater;
  } catch (error) {
    console.error('❌ No se pudo cargar electron-updater:', error);
    avisarActualizacion({ estado: 'error', detalle: 'falta una parte de StreamSync. Vuelve a instalarla.' });
    return;
  }

  if (!autoUpdater) {
    console.error('❌ electron-updater no exportó autoUpdater; se continúa sin buscar actualizaciones.');
    avisarActualizacion({ estado: 'error', detalle: 'falta una parte de StreamSync. Vuelve a instalarla.' });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => {
    console.log('🔎 Buscando actualizaciones...');
    // Si ya hay una descargada, se sigue diciendo que está lista.
    if (estadoActualizacion.estado !== 'lista') avisarActualizacion({ estado: 'buscando' });
  });

  autoUpdater.on('update-available', (info) => {
    console.log(`⚡ Update disponible: ${info.version}`);
    if (estadoActualizacion.estado !== 'lista') avisarActualizacion({ estado: 'descargando', nueva: info.version, porcentaje: 0 });
  });

  autoUpdater.on('update-not-available', () => {
    console.log('✅ Ya estás en la versión más reciente');
    avisarActualizacion({ estado: 'al-dia' });
  });

  autoUpdater.on('error', (error) => {
    console.error('❌ Error en autoUpdater:', error);
    if (estadoActualizacion.estado !== 'lista') avisarActualizacion({ estado: 'error', detalle: explicarErrorActualizacion(error) });
  });

  autoUpdater.on('download-progress', (progress) => {
    console.log(`⬇️ Descargando update: ${Math.round(progress.percent)}%`);
    avisarActualizacion({ estado: 'descargando', porcentaje: Math.round(progress.percent) });
  });

  // Nunca se ofrece reiniciar durante un LIVE (antes salía la ventana con
  // «Reiniciar ahora» marcado aunque estuvieras en vivo). Si estás en vivo se
  // vuelve a mirar cada minuto; si no, se instala sola al cerrar StreamSync
  // (y tampoco al cerrarla en pleno LIVE: ver decideInstallOnQuit).
  const updateOffer = createUpdateOffer({
    isLive: () => Boolean(backendModule?.isLiveInProgress?.()),
    ask: async (info) => {
      const options = {
        type: 'info',
        buttons: ['Después', 'Reiniciar ahora'],
        defaultId: 0,
        cancelId: 0,
        title: 'Actualización lista',
        message: `La versión ${info.version} ya se descargó.`,
        detail: 'Puedes reiniciar StreamSync ahora para instalarla, o se instalará sola cuando la cierres sin estar en vivo.',
      };
      const { response } = mainWindow && !mainWindow.isDestroyed()
        ? await dialog.showMessageBox(mainWindow, options)
        : await dialog.showMessageBox(options);
      return response === 1;
    },
    // Sin ventanas del instalador y StreamSync se vuelve a abrir sola
    // (antes se abría el instalador y había que abrir StreamSync a mano).
    install: () => autoUpdater.quitAndInstall(true, true),
    onBlocked: () => {
      const options = {
        type: 'info',
        buttons: ['Entendido'],
        title: 'Estás en vivo',
        message: 'No se reinicia durante el LIVE.',
        detail: 'La actualización se instalará cuando cierres StreamSync después del LIVE.',
      };
      if (mainWindow && !mainWindow.isDestroyed()) dialog.showMessageBox(mainWindow, options);
      else dialog.showMessageBox(options);
    },
  });
  stopUpdateOffer = () => updateOffer.stop();
  // Se llama al empezar a cerrar, ANTES de apagar el servidor: si estás en
  // vivo, la actualización no se instala al cerrar (se instalará la próxima
  // vez que cierres StreamSync sin LIVE).
  decideInstallOnQuit = () => {
    autoUpdater.autoInstallOnAppQuit = updateOffer.installOnQuit();
  };

  autoUpdater.on('update-downloaded', (info) => {
    avisarActualizacion({ estado: 'lista', nueva: info.version, porcentaje: 100 });
    updateOffer.downloaded(info).catch((error) => {
      console.error('❌ Error al ofrecer la actualización:', error);
    });
  });

  // checkForUpdates (sin «AndNotify»): el aviso de Windows de electron-updater
  // sale en inglés y aparece en pantalla; el nuestro es la ventana de arriba.
  autoUpdater.checkForUpdates().catch((error) => {
    console.error('❌ No se pudo verificar actualizaciones:', error);
  });

  clearInterval(updateInterval);
  updateInterval = setInterval(() => {
    autoUpdater.checkForUpdates().catch((error) => {
      console.error('❌ No se pudo verificar actualizaciones:', error);
    });
  }, 1000 * 60 * 30);
}

// Arranca el servidor en el puerto 3000. Si otro programa lo usa, dice cuál
// y deja reintentar (antes se cambiaba al 3001 en silencio y las fuentes de
// Streamlabs, que apuntan al 3000, dejaban de recibir nada).
async function startBackendOrAsk() {
  for (;;) {
    try {
      await startBackend();
      return true;
    } catch (error) {
      if (error.code !== 'PUERTO_OCUPADO') throw error;
      const { response } = await dialog.showMessageBox({
        type: 'warning',
        buttons: ['Reintentar', 'Salir'],
        defaultId: 0,
        cancelId: 1,
        title: 'El puerto 3000 está ocupado',
        message: 'StreamSync no puede abrirse todavía.',
        detail: error.message,
      });
      if (response !== 0) return false;
    }
  }
}

async function initializeApp() {
  try {
    if (!(await startBackendOrAsk())) {
      app.quit();
      return;
    }

    await createWindow();
    await setupAutoUpdater();
  } catch (error) {
    console.error('❌ No se pudo iniciar StreamSync Desktop:', error);
    dialog.showErrorBox(
      'Error al iniciar StreamSync',
      `${error.message}\n\nOcurrió un error al arrancar la aplicación.`
    );
    app.quit();
  }
}

// Una sola ventana: si abres StreamSync otra vez, se trae al frente la que ya
// estaba abierta (antes se abría otra copia con otro servidor).
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

// Desde Electron 43 la ventana para elegir un archivo o una carpeta ya no
// recuerda dónde la dejaste: abre siempre en «Descargas». Aquí se recuerda la
// última carpeta de cada ventana mientras StreamSync esté abierto.
const ultimaCarpeta = {};
function conCarpetaAnterior(tipo, opciones) {
  return ultimaCarpeta[tipo] ? { ...opciones, defaultPath: ultimaCarpeta[tipo] } : opciones;
}
function recordarCarpeta(tipo, ruta, esCarpeta = false) {
  if (ruta) ultimaCarpeta[tipo] = esCarpeta ? ruta : path.dirname(ruta);
}

// Elegir el programa de Java con la ventana de Windows (antes se escribía la
// ruta a mano y el servidor ejecutaba lo que llegara).
ipcMain.handle('elegir-java', async () => {
  const result = await dialog.showOpenDialog(mainWindow, conCarpetaAnterior('java', {
    title: 'Elige el programa de Java (java.exe)',
    properties: ['openFile'],
    filters: [{ name: 'Java (java.exe, javaw.exe)', extensions: ['exe'] }],
  }));
  const ruta = result.canceled ? null : result.filePaths[0] || null;
  recordarCarpeta('java', ruta);
  return ruta;
});

// «Preparar directo»: elegir un programa para abrirlo con el botón «Abrir».
// Si es un acceso directo (.lnk), también se lee a qué programa apunta (para
// saber si ya está abierto).
ipcMain.handle('elegir-programa', async () => {
  const result = await dialog.showOpenDialog(mainWindow, conCarpetaAnterior('programa', {
    title: 'Elige el programa que quieres abrir antes del directo',
    properties: ['openFile'],
    filters: [{ name: 'Programas y accesos directos', extensions: ['exe', 'lnk'] }],
  }));
  const ruta = result.canceled ? null : result.filePaths[0] || null;
  if (!ruta) return null;
  recordarCarpeta('programa', ruta);
  let destino = null;
  if (/\.lnk$/i.test(ruta)) {
    try {
      destino = shell.readShortcutLink(ruta).target || null;
    } catch {
      /* acceso directo sin destino legible */
    }
  }
  return { ruta, destino };
});

// «Mis LIVE»: elegir una carpeta (por ejemplo, la de tus grabaciones).
ipcMain.handle('elegir-carpeta', async (_event, titulo) => {
  const result = await dialog.showOpenDialog(mainWindow, conCarpetaAnterior('carpeta', {
    title: typeof titulo === 'string' && titulo ? titulo.slice(0, 120) : 'Elige una carpeta',
    properties: ['openDirectory'],
  }));
  const ruta = result.canceled ? null : result.filePaths[0] || null;
  recordarCarpeta('carpeta', ruta, true);
  return ruta;
});

// «Recortes»: abrir la carpeta de un recorte listo. Solo carpetas que estén
// dentro de «Recortes StreamSync» (no cualquier ruta que pida la página).
ipcMain.handle('abrir-carpeta-recortes', async (_event, carpeta) => {
  try {
    const dir = typeof carpeta === 'string' ? path.resolve(carpeta) : '';
    if (!dir.split(path.sep).includes('Recortes StreamSync') || !fs.statSync(dir).isDirectory()) {
      return { ok: false, error: 'Esa no es una carpeta de recortes.' };
    }
    const error = await shell.openPath(dir);
    return error ? { ok: false, error: `No se pudo abrir la carpeta: ${error}` } : { ok: true };
  } catch (err) {
    return { ok: false, error: `No se pudo abrir la carpeta: ${err.message}` };
  }
});

// Botón «Abrir carpeta de mis LIVE»: abre en el Explorador la carpeta donde se
// guarda cada LIVE (una subcarpeta por LIVE, con eventos.csv y minutos.csv).
ipcMain.handle('abrir-carpeta-lives', async () => {
  const dir = path.join(getDataDir(), 'lives');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) return { ok: false, error: `No se pudo abrir la carpeta de tus LIVE: ${error}` };
    return { ok: true, path: dir };
  } catch (err) {
    return { ok: false, error: `No se pudo abrir la carpeta de tus LIVE: ${err.message}` };
  }
});

if (isFirstInstance) app.whenReady().then(initializeApp);

app.on('window-all-closed', async () => {
  decideInstallOnQuit(); // antes de apagar el servidor
  clearInterval(updateInterval);
  stopUpdateOffer();

  if (process.platform !== 'darwin') {
    await stopBackend();
    app.quit();
  }
});

app.on('before-quit', async () => {
  decideInstallOnQuit(); // antes de apagar el servidor
  clearInterval(updateInterval);
  stopUpdateOffer();
  await stopBackend();
});

app.on('activate', async () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    await createWindow();
  }
});
