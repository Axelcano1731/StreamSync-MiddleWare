// test/helpers/setup.js
//
// Ayudas comunes para las pruebas: carpeta de datos temporal y un "io" falso
// que guarda todo lo que el servidor emitiría a los overlays y al panel.
import fs from 'fs';
import os from 'os';
import path from 'path';

// Crea una carpeta de datos vacía (o con archivos de ejemplo) y la deja como
// carpeta de datos de StreamSync. Debe llamarse ANTES de importar los servicios.
export function useTempDataDir(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'streamsync-prueba-'));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  process.env.STREAMSYNC_DATA_DIR = dir;
  return dir;
}

export function createFakeIo() {
  const emitted = [];
  const record = (ns) => (event, data) => {
    emitted.push({ ns, event, data, at: Date.now() });
    return true;
  };
  const io = {
    emitted,
    emit: record('/'),
    of: (ns) => ({ emit: record(ns) }),
    // Eventos emitidos al espacio principal con ese nombre.
    sent: (event, ns = '/') => emitted.filter((e) => e.event === event && e.ns === ns).map((e) => e.data),
    clear: () => {
      emitted.length = 0;
    },
  };
  return io;
}

// Espera a que se vacíen las tareas pendientes (promesas y temporizadores 0).
export const flush = () => new Promise((resolve) => setImmediate(resolve));

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
