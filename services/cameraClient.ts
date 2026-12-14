/**
 * Browser calls for /api/camera. The upstream host is not in this file.
 */

import { pushMjpegChunk } from '../utils/mjpegFrames';
import { cameraSessionNeedsRefresh, LIVE_FIRST_FRAME_MS } from '../utils/cameraTiming';
import { cameraTilesFromListBody, type CameraTile } from '../utils/cameraTiles';

const STORAGE_KEY = 'boundaries_camera_session';

export interface StoredCameraSession {
  token: string;
  expiresAt: number;
  email: string;
}

export interface CameraCallError {
  ok: false;
  status: number;
  error: string;
}

function readStoredCameraSession(): StoredCameraSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredCameraSession;
    if (!parsed || typeof parsed.token !== 'string' || typeof parsed.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt)) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return {
      token: parsed.token,
      expiresAt: parsed.expiresAt,
      email: typeof parsed.email === 'string' ? parsed.email.trim().toLowerCase() : '',
    };
  } catch {
    return null;
  }
}

/**
 * Token to send on an image request. A session inside the renewal window is
 * kept in localStorage even after exp, so the next open can renew it.
 * Past that window it is removed.
 */
export function readCameraSession(now = Date.now()): StoredCameraSession | null {
  const stored = readStoredCameraSession();
  if (!stored) return null;
  if (cameraSessionNeedsRefresh(stored.expiresAt, now) === 'expired') {
    localStorage.removeItem(STORAGE_KEY);
    return null;
  }
  if (stored.expiresAt <= now) return null;
  return stored;
}

export function writeCameraSession(session: StoredCameraSession): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({
    token: session.token,
    expiresAt: session.expiresAt,
    email: session.email.trim().toLowerCase(),
  }));
}

export function clearCameraSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

async function firebaseIdToken(): Promise<string | null> {
  try {
    const firebaseAuth = (window as unknown as { firebase?: { auth?: () => { currentUser?: { getIdToken?: () => Promise<string> } } } }).firebase;
    const current = firebaseAuth?.auth?.()?.currentUser;
    if (!current?.getIdToken) return null;
    const token = await current.getIdToken();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * Firebase first when that login exists, then the BrewShift camera session.
 * A rejected Firebase token must not hide a valid camera session.
 */
export function cameraAuthorizationCandidates(firebaseToken: string | null, sessionToken: string | null): string[] {
  const out: string[] = [];
  if (firebaseToken) out.push(`Bearer ${firebaseToken}`);
  if (sessionToken) {
    const bearer = `Bearer ${sessionToken}`;
    if (bearer !== out[0]) out.push(bearer);
  }
  return out;
}

/** Firebase ID token when that session exists, otherwise the BrewShift camera session. */
export async function cameraAuthorizationHeader(): Promise<string | null> {
  const candidates = cameraAuthorizationCandidates(await firebaseIdToken(), readCameraSession()?.token ?? null);
  return candidates[0] ?? null;
}

let boundCameraEmail: string | null = null;
let renewing: Promise<boolean> | null = null;

/** Who the open BrewShift login is, so a saved camera session for someone else is not renewed. */
export function bindCameraSessionUser(email: string | null): void {
  const clean = (email || '').trim().toLowerCase();
  boundCameraEmail = clean || null;
}

async function renewStoredCameraSession(): Promise<boolean> {
  const now = Date.now();
  const stored = readStoredCameraSession();
  if (!stored) return false;
  if (boundCameraEmail && stored.email && stored.email !== boundCameraEmail) {
    clearCameraSession();
    return false;
  }
  const freshness = cameraSessionNeedsRefresh(stored.expiresAt, now);
  if (freshness === 'expired') {
    clearCameraSession();
    return false;
  }
  if (freshness === 'fresh') return true;
  try {
    const response = await fetch('/api/camera', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${stored.token}`,
      },
      cache: 'no-store',
      body: JSON.stringify({ refresh: true }),
    });
    const body = await response.json().catch(() => ({} as { token?: string; expiresAt?: number; email?: string; error?: string }));
    if (response.ok && typeof body.token === 'string' && typeof body.expiresAt === 'number') {
      const email = typeof body.email === 'string' && body.email.trim() ? body.email : stored.email;
      writeCameraSession({ token: body.token, expiresAt: body.expiresAt, email });
      return true;
    }
    if (response.status === 401 || response.status === 403) {
      clearCameraSession();
      return false;
    }
    return stored.expiresAt > now;
  } catch {
    return stored.expiresAt > now;
  }
}

/**
 * Slide the saved camera session forward when it is close to expiring or
 * already inside the renewal window. No password. Safe to call on every
 * snapshot; a fresh session does not hit the network.
 */
export function ensureCameraSession(): Promise<boolean> {
  if (renewing) return renewing;
  renewing = renewStoredCameraSession().finally(() => {
    renewing = null;
  });
  return renewing;
}

export function cameraErrorMessage(status: number, error: string): string {
  if (status === 401 || error === 'unauthorized') return 'Enter your password to view this camera.';
  if (status === 403 || error === 'forbidden') return "You don't have access to this camera.";
  if (error === 'camera sign-in not configured') return "Camera sign-in isn't configured on the server yet.";
  if (error === 'camera not configured' || status === 503) return "Camera isn't set up on the server yet.";
  return 'Camera offline';
}

export async function mintCameraSession(
  email: string,
  password: string,
): Promise<{ ok: true; expiresAt: number } | CameraCallError> {
  let response: Response;
  try {
    response = await fetch('/api/camera', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return { ok: false, status: 0, error: 'camera offline' };
  }
  const body = await response.json().catch(() => ({} as { error?: string; token?: string; expiresAt?: number }));
  if (!response.ok || typeof body.token !== 'string' || typeof body.expiresAt !== 'number') {
    const error = typeof body.error === 'string' ? body.error : 'unauthorized';
    return { ok: false, status: response.status, error };
  }
  writeCameraSession({ token: body.token, expiresAt: body.expiresAt, email: email.trim().toLowerCase() });
  return { ok: true, expiresAt: body.expiresAt };
}

async function authedGet(url: string, signal: AbortSignal): Promise<Response | CameraCallError> {
  if (!signal.aborted) await ensureCameraSession();
  const candidates = cameraAuthorizationCandidates(await firebaseIdToken(), readCameraSession()?.token ?? null);
  if (candidates.length === 0) return { ok: false, status: 401, error: 'unauthorized' };
  let last: Response | CameraCallError = { ok: false, status: 401, error: 'unauthorized' };
  for (let i = 0; i < candidates.length; i++) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        signal,
        headers: { Authorization: candidates[i] },
      });
      const retry = response.status === 401 && i < candidates.length - 1;
      if (!retry) return response;
      try { await response.body?.cancel(); } catch { /* try the camera session */ }
      last = response;
    } catch (error) {
      if (signal.aborted) throw error;
      return { ok: false, status: 0, error: 'camera offline' };
    }
  }
  return last;
}

/** GET a BrewShift API with the same bearer the camera tiles use. */
export function fetchWithCameraAuth(url: string, signal: AbortSignal): Promise<Response | CameraCallError> {
  return authedGet(url, signal);
}

export async function fetchCameraList(
  signal: AbortSignal,
): Promise<{ ok: true; cameras: CameraTile[] } | CameraCallError> {
  const response = await authedGet('/api/camera?mode=list', signal);
  if (!(response instanceof Response)) return response;
  if (!response.ok) {
    const body = await response.json().catch(() => ({} as { error?: string }));
    return { ok: false, status: response.status, error: typeof body.error === 'string' ? body.error : 'camera offline' };
  }
  const body = await response.json().catch(() => null);
  const cameras = cameraTilesFromListBody(body);
  if (!cameras) return { ok: false, status: 502, error: 'camera offline' };
  return { ok: true, cameras };
}

export async function fetchCameraSnapshot(
  id: string,
  signal: AbortSignal,
): Promise<{ ok: true; blob: Blob } | CameraCallError> {
  const response = await authedGet(`/api/camera?id=${encodeURIComponent(id)}&mode=snapshot`, signal);
  if (!(response instanceof Response)) return response;
  if (!response.ok) {
    const body = await response.json().catch(() => ({} as { error?: string }));
    return { ok: false, status: response.status, error: typeof body.error === 'string' ? body.error : 'camera offline' };
  }
  const blob = await response.blob();
  if (!blob.size) return { ok: false, status: 502, error: 'camera offline' };
  return { ok: true, blob };
}

export interface StreamRead {
  frames: number;
  reason: 'ended' | 'aborted' | 'no-frame' | 'http';
  status?: number;
  error?: string;
}

/**
 * Read a proxied MJPEG response and hand each newest frame to onFrame.
 * Stops if nothing arrives within LIVE_FIRST_FRAME_MS (the function may be
 * buffered until its time limit, which is not a usable live view).
 */
export async function consumeCameraStream(
  id: string,
  signal: AbortSignal,
  onFrame: (blob: Blob) => void,
): Promise<StreamRead> {
  const local = new AbortController();
  const forward = () => local.abort(signal.reason);
  if (signal.aborted) local.abort(signal.reason);
  else signal.addEventListener('abort', forward, { once: true });

  let frames = 0;
  const timer = setTimeout(() => {
    if (frames === 0) local.abort('no-frame');
  }, LIVE_FIRST_FRAME_MS);

  try {
    const response = await authedGet(`/api/camera?id=${encodeURIComponent(id)}&mode=stream`, local.signal);
    if (!(response instanceof Response)) {
      return { frames: 0, reason: 'http', status: response.status, error: response.error };
    }
    if (!response.ok || !response.body) {
      const body = await response.json().catch(() => ({} as { error?: string }));
      return {
        frames: 0,
        reason: 'http',
        status: response.status,
        error: typeof body.error === 'string' ? body.error : 'camera offline',
      };
    }
    const reader = response.body.getReader();
    let rest = new Uint8Array();
    while (!local.signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const scanned = pushMjpegChunk(rest, value);
      rest = scanned.rest;
      if (scanned.frames.length > 0) {
        frames += scanned.frames.length;
        const last = scanned.frames[scanned.frames.length - 1];
        onFrame(new Blob([last], { type: 'image/jpeg' }));
      }
    }
    try { await reader.cancel(); } catch { /* closed */ }
    if (local.signal.aborted && local.signal.reason === 'no-frame' && frames === 0) {
      return { frames: 0, reason: 'no-frame' };
    }
    if (local.signal.aborted) return { frames, reason: 'aborted' };
    return { frames, reason: 'ended' };
  } catch (error) {
    if (local.signal.reason === 'no-frame') return { frames, reason: 'no-frame' };
    if (signal.aborted || local.signal.aborted) return { frames, reason: 'aborted' };
    return { frames, reason: 'http', status: 0, error: 'camera offline' };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', forward);
  }
}
