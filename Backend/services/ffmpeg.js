// services/ffmpeg.js
//
// ffmpeg ya está en tu PC (instalado con winget, y Streamlabs trae uno), así
// que StreamSync no agrega ninguna librería: busca el programa y lo usa para
// saber cuánto dura una grabación y (en «Recortes») para cortarla.
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';

let override; // solo pruebas
let cached = null; // { at, path }

const EXE = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';

function candidates() {
  const local = process.env.LOCALAPPDATA || '';
  const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const list = [];
  if (process.env.STREAMSYNC_FFMPEG) list.push(process.env.STREAMSYNC_FFMPEG);
  if (local) {
    // winget deja un acceso en Links y el programa en Packages\Gyan.FFmpeg...
    list.push(path.join(local, 'Microsoft', 'WinGet', 'Links', EXE));
    const packages = path.join(local, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const pkg of fs.readdirSync(packages)) {
        if (!/ffmpeg/i.test(pkg)) continue;
        for (const sub of fs.readdirSync(path.join(packages, pkg))) list.push(path.join(packages, pkg, sub, 'bin', EXE));
      }
    } catch {
      /* sin winget */
    }
  }
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) list.push(path.join(dir, EXE));
  list.push(path.join('C:\\ffmpeg', 'bin', EXE), path.join(programFiles, 'ffmpeg', 'bin', EXE));
  // El que trae Streamlabs (al final: puede venir con menos funciones).
  list.push(path.join(programFiles, 'Streamlabs OBS', 'resources', 'app.asar.unpacked', 'node_modules', 'obs-studio-node', EXE));
  return list;
}

// Solo para pruebas: fijar la ruta (o null para «no hay ffmpeg»).
export function _setFfmpegForTests(file) {
  override = file;
  cached = null;
}

export function findFfmpeg() {
  if (override !== undefined) return override;
  if (cached && Date.now() - cached.at < 60_000) return cached.path;
  const found =
    candidates().find((file) => {
      try {
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    }) || null;
  cached = { at: Date.now(), path: found };
  return found;
}

// Cuántos segundos dura un video (null si no se sabe; por ejemplo, una
// grabación mp4 que todavía se está grabando).
export function probeDuration(file, { timeoutMs = 20_000 } = {}) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) return Promise.resolve(null);
  return new Promise((resolve) => {
    let err = '';
    let proc;
    try {
      proc = spawn(ffmpeg, ['-hide_banner', '-nostdin', '-i', file], { windowsHide: true });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => proc.kill(), timeoutMs);
    proc.stderr.on('data', (chunk) => {
      if (err.length < 50_000) err += chunk;
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    proc.on('close', () => {
      clearTimeout(timer);
      const m = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + parseFloat(m[3]) : null);
    });
  });
}
