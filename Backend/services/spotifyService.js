// services/spotifyService.js
// Spotify integration using Authorization Code Flow with PKCE
// User only needs a free Client ID from developer.spotify.com

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// La sesión (refresh token) se guarda en Backend/data/ (ignorado por git) para
// no tener que volver a autorizar Spotify cada vez que se reinicia la app.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AUTH_FILE = path.join(__dirname, '..', 'data', 'spotifyAuth.json');

function saveAuth() {
  try {
    fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
    fs.writeFileSync(
      AUTH_FILE,
      JSON.stringify({ clientId: spotifyState.clientId, refreshToken: spotifyState.refreshToken }),
      'utf-8'
    );
  } catch (err) {
    console.warn('🎵 No se pudo guardar la sesión de Spotify:', err.message);
  }
}

function clearAuth() {
  try { fs.rmSync(AUTH_FILE, { force: true }); } catch { /* ignore */ }
}

let spotifyState = {
  accessToken: null,
  refreshToken: null,
  expiresAt: 0,
  clientId: null,
  redirectUri: 'http://localhost:3000/api/spotify/callback',
  codeVerifier: null,
  isConnected: false,
  currentTrack: null,
};

// PKCE helpers
function generateCodeVerifier() {
  return crypto.randomBytes(32).toString('base64url');
}

async function generateCodeChallenge(verifier) {
  const hash = crypto.createHash('sha256').update(verifier).digest();
  return hash.toString('base64url');
}

/**
 * Initialize Spotify with a client ID
 */
export function setClientId(clientId) {
  spotifyState.clientId = clientId;
}

export function setRedirectUri(uri) {
  spotifyState.redirectUri = uri;
}

/**
 * Get the authorization URL for Spotify OAuth PKCE flow
 */
export async function getAuthUrl(clientId) {
  spotifyState.clientId = clientId;
  spotifyState.codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(spotifyState.codeVerifier);

  const scopes = [
    'user-read-playback-state',
    'user-modify-playback-state',
    'user-read-currently-playing',
  ].join(' ');

  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: spotifyState.redirectUri,
    scope: scopes,
    code_challenge_method: 'S256',
    code_challenge: codeChallenge,
    state: crypto.randomBytes(16).toString('hex'),
  });

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

/**
 * Exchange authorization code for tokens
 */
export async function handleCallback(code) {
  if (!spotifyState.clientId || !spotifyState.codeVerifier) {
    throw new Error('Missing client ID or code verifier');
  }

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: spotifyState.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: spotifyState.redirectUri,
      code_verifier: spotifyState.codeVerifier,
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Token exchange failed: ${err}`);
  }

  const data = await response.json();
  spotifyState.accessToken = data.access_token;
  spotifyState.refreshToken = data.refresh_token;
  spotifyState.expiresAt = Date.now() + data.expires_in * 1000;
  spotifyState.isConnected = true;
  spotifyState.codeVerifier = null;
  saveAuth();

  console.log('🎵 Spotify connected successfully');
  return true;
}

/**
 * Restaura la sesión guardada al arrancar el backend (sin volver a autorizar).
 */
export async function restoreSpotifySession() {
  try {
    if (!fs.existsSync(AUTH_FILE)) return false;
    const saved = JSON.parse(fs.readFileSync(AUTH_FILE, 'utf-8'));
    if (!saved?.clientId || !saved?.refreshToken) return false;

    spotifyState.clientId = saved.clientId;
    spotifyState.refreshToken = saved.refreshToken;

    const ok = await refreshAccessToken();
    spotifyState.isConnected = ok;
    console.log(ok ? '🎵 Spotify restaurado desde la sesión guardada' : '🎵 La sesión guardada de Spotify caducó; hay que reconectar');
    return ok;
  } catch (err) {
    console.warn('🎵 No se pudo restaurar Spotify:', err.message);
    return false;
  }
}

/**
 * Refresh the access token
 */
async function refreshAccessToken() {
  if (!spotifyState.refreshToken || !spotifyState.clientId) return false;

  try {
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: spotifyState.clientId,
        grant_type: 'refresh_token',
        refresh_token: spotifyState.refreshToken,
      }),
    });

    if (!response.ok) {
      spotifyState.isConnected = false;
      return false;
    }

    const data = await response.json();
    spotifyState.accessToken = data.access_token;
    if (data.refresh_token) {
      spotifyState.refreshToken = data.refresh_token;
      saveAuth(); // Spotify puede rotar el refresh token
    }
    spotifyState.expiresAt = Date.now() + data.expires_in * 1000;
    return true;
  } catch (err) {
    console.error('Spotify refresh error:', err);
    spotifyState.isConnected = false;
    return false;
  }
}

/**
 * Make an authenticated Spotify API request
 */
async function spotifyRequest(endpoint, options = {}) {
  if (!spotifyState.isConnected) return null;

  // Refresh token if expired
  if (Date.now() >= spotifyState.expiresAt - 60000) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) return null;
  }

  const url = endpoint.startsWith('http') ? endpoint : `https://api.spotify.com/v1${endpoint}`;

  try {
    const response = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${spotifyState.accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    if (response.status === 204) return {}; // No content (success)
    if (!response.ok) {
      // 404 NO_ACTIVE_DEVICE = Spotify cerrado/sin reproducir · 403 = falta Premium
      let detail = '';
      try { detail = (await response.text()).slice(0, 200); } catch { /* ignore */ }
      console.warn(`🎵 Spotify API error ${response.status} en ${options.method || 'GET'} ${endpoint.split('?')[0]}: ${detail}`);
      return null;
    }

    // Algunos endpoints (p. ej. añadir a la cola) responden 200 con un cuerpo que
    // no es JSON. Eso es un éxito, no un error.
    const text = await response.text();
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return {};
    }
  } catch (err) {
    console.error('Spotify request error:', err);
    return null;
  }
}

/**
 * Get currently playing track
 */
export async function getCurrentTrack() {
  const data = await spotifyRequest('/me/player/currently-playing');
  if (!data || !data.item) {
    spotifyState.currentTrack = null;
    return null;
  }

  const track = {
    isPlaying: data.is_playing,
    name: data.item.name,
    artist: data.item.artists.map(a => a.name).join(', '),
    album: data.item.album.name,
    albumArt: data.item.album.images[0]?.url || null,
    duration: data.item.duration_ms,
    progress: data.progress_ms,
    uri: data.item.uri,
  };

  spotifyState.currentTrack = track;
  return track;
}

/**
 * Search for a track and play it
 */
export async function searchAndPlay(query) {
  const searchResult = await spotifyRequest(`/search?q=${encodeURIComponent(query)}&type=track&limit=1`);
  if (!searchResult?.tracks?.items?.length) return null;

  const track = searchResult.tracks.items[0];

  const played = await spotifyRequest('/me/player/play', {
    method: 'PUT',
    body: JSON.stringify({ uris: [track.uri] }),
  });
  if (!played) return { error: true };

  return {
    name: track.name,
    artist: track.artists.map(a => a.name).join(', '),
    albumArt: track.album.images[0]?.url || null,
  };
}

/**
 * Search for a track and add it to the playback queue (does not interrupt
 * what is playing). Returns the track info, null if nothing was found, or
 * { error } if Spotify refused the request (no active device, no Premium...).
 */
export async function searchAndQueue(query) {
  const searchResult = await spotifyRequest(`/search?q=${encodeURIComponent(query)}&type=track&limit=1`);
  if (!searchResult?.tracks?.items?.length) return null;

  const track = searchResult.tracks.items[0];

  const queued = await spotifyRequest(`/me/player/queue?uri=${encodeURIComponent(track.uri)}`, {
    method: 'POST',
  });
  if (!queued) return { error: true };

  return {
    name: track.name,
    artist: track.artists.map(a => a.name).join(', '),
    albumArt: track.album.images[0]?.url || null,
  };
}

/**
 * Skip to next track
 */
export async function skipTrack() {
  await spotifyRequest('/me/player/next', { method: 'POST' });
  // Wait a moment then get current track
  await new Promise(r => setTimeout(r, 500));
  return await getCurrentTrack();
}

/**
 * Pause/Resume playback
 */
export async function togglePlayback() {
  const current = await getCurrentTrack();
  if (!current) return null;

  if (current.isPlaying) {
    await spotifyRequest('/me/player/pause', { method: 'PUT' });
  } else {
    await spotifyRequest('/me/player/play', { method: 'PUT' });
  }

  return await getCurrentTrack();
}

/**
 * Get connection status
 */
export function getSpotifyStatus() {
  return {
    isConnected: spotifyState.isConnected,
    currentTrack: spotifyState.currentTrack,
    clientId: spotifyState.clientId ? '***' + spotifyState.clientId.slice(-4) : null,
  };
}

/**
 * Disconnect Spotify
 */
export function disconnectSpotify() {
  spotifyState = {
    ...spotifyState,
    accessToken: null,
    refreshToken: null,
    expiresAt: 0,
    isConnected: false,
    currentTrack: null,
  };
  clearAuth();
  console.log('🎵 Spotify disconnected');
}
