// services/portCheck.js
//
// StreamSync siempre usa el mismo puerto (3000): tus fuentes de Streamlabs y
// TikTok LIVE Studio apuntan ahí. Si otro programa ya lo usa, se dice cuál
// es, en vez de cambiarse a otro puerto en silencio.
import net from 'net';
import { execFile } from 'child_process';

// ¿Alguien contesta ya en ese puerto? Se prueba conectando (y no solo
// abriendo el puerto) porque en Windows dos programas pueden abrir el mismo
// puerto si uno escucha en "todas las direcciones" y el otro en 127.0.0.1.
export function isPortAnswering(port, host = '127.0.0.1', timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

function run(command, args) {
  return new Promise((resolve) => {
    execFile(command, args, { windowsHide: true, timeout: 5000 }, (error, stdout) => {
      resolve(error ? '' : String(stdout));
    });
  });
}

// Qué programa escucha en el puerto (solo Windows). { pid, name } o null.
export async function findPortOwner(port) {
  if (process.platform !== 'win32') return null;
  const netstat = await run('netstat', ['-ano']);
  let pid = null;
  for (const line of netstat.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    // Proto  Dirección local  Dirección remota  Estado  PID
    if (parts.length < 5 || parts[0].toUpperCase() !== 'TCP') continue;
    if (!parts[1].endsWith(`:${port}`) || parts[3].toUpperCase() !== 'LISTENING') continue;
    pid = parts[4];
    break;
  }
  if (!pid) return null;
  const tasklist = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
  const match = tasklist.match(/^"([^"]+)"/m);
  return { pid: Number(pid), name: match ? match[1] : null };
}

// El error que ve la persona.
export async function portBusyError(port) {
  const owner = await findPortOwner(port).catch(() => null);
  let message;
  if (owner?.name && /streamsync|electron/i.test(owner.name)) {
    message = `Ya hay otro StreamSync abierto usando el puerto ${port} («${owner.name}», proceso ${owner.pid}). Ciérralo y pulsa «Reintentar».`;
  } else {
    const who = owner?.name ? `«${owner.name}» (proceso ${owner.pid})` : 'otro programa';
    message = `El puerto ${port} está ocupado por ${who}. StreamSync lo necesita porque tus fuentes de Streamlabs y TikTok LIVE Studio apuntan ahí. Cierra ese programa y pulsa «Reintentar».`;
  }
  const error = new Error(message);
  error.code = 'PUERTO_OCUPADO';
  error.port = port;
  error.owner = owner;
  return error;
}
