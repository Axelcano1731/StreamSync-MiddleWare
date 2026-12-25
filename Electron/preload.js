// preload.js
//
// Lo único que el panel puede pedirle a Windows desde la app de escritorio.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamsync', {
  // Abre la ventana de Windows para elegir java.exe. Devuelve la ruta o null.
  elegirJava: () => ipcRenderer.invoke('elegir-java'),
  // Abre en el Explorador la carpeta con los datos de cada LIVE.
  abrirCarpetaLives: () => ipcRenderer.invoke('abrir-carpeta-lives'),
  // «Preparar directo»: elegir un programa (.exe o acceso directo). { ruta, destino } o null.
  elegirPrograma: () => ipcRenderer.invoke('elegir-programa'),
  // «Mis LIVE»: elegir una carpeta (la de tus grabaciones). Ruta o null.
  elegirCarpeta: (titulo) => ipcRenderer.invoke('elegir-carpeta', titulo),
  // «Recortes»: abrir la carpeta donde quedó un recorte.
  abrirCarpetaRecortes: (carpeta) => ipcRenderer.invoke('abrir-carpeta-recortes', carpeta),
  // Ajustes → «Actualizaciones»: en qué van (buscando, descargando, lista, error).
  estadoActualizacion: () => ipcRenderer.invoke('estado-actualizacion'),
  // Avisa cada cambio. Devuelve una función para dejar de escuchar.
  alCambiarActualizacion: (alCambiar) => {
    const escucha = (_evento, estado) => alCambiar(estado);
    ipcRenderer.on('actualizacion', escucha);
    return () => ipcRenderer.removeListener('actualizacion', escucha);
  },
});
