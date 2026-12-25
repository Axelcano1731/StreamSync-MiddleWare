// preload.js
//
// Lo único que el panel puede pedirle a Windows desde la app de escritorio.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('streamsync', {
  // Abre la ventana de Windows para elegir java.exe. Devuelve la ruta o null.
  elegirJava: () => ipcRenderer.invoke('elegir-java'),
});
