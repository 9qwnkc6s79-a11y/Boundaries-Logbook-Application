/**
 * Server-side camera proxy helpers. Safe to import from api/camera.ts and tests.
 * Do not import this from React — it has no upstream host, but it does session
 * signing and password checks that belong on the server.
 */

import { verifyPassword } from './passwordUtils.js';
import { allowedCameraById, cleanCameraName, roleCanViewCamera, type CameraTile } from './cameraTiles.js';
import { SESSION_REFRESH_GRACE_MS, SESSION_TTL_MS } from './cameraTiming.js';
import type { UserRecord } from './userRecords.js';

export interface CameraPrincipal {
  id: string;
  email: string;
  role: string;
}

export interface CameraSessionClaims {
  sub: string;
  email: string;
  role: string;
  exp: number;
}

export type CameraAccess =
  | { ok: true; principal: CameraPrincipal }
  | { ok: false; status: 401 | 403; error: 'unauthorized' | 'forbidden' };

const SESSION_TOKEN_MAX = 4096;

export function firstQuery(value: unknown): string {
  if (Array.isArray(value)) return firstQuery(value[0]);
  if (typeof value === 'string') return value.trim();
  return '';
}

export function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
}

export function readBearer(authorization: string | undefined): string | null {
  const match = /^Bearer\s+(\S+)\s*$/i.exec((authorization || '').trim());
  return match ? match[1] : null;
}

/** Firebase ID tokens are three-segment JWTs. BrewShift camera sessions are two. */
export function bearerKind(token: string): 'firebase' | 'session' | 'unknown' {
  const parts = token.split('.');
  if (parts.length === 3 && parts.every(part => part.length > 0)) return 'firebase';
  if (parts.length === 2 && parts.every(part => part.length > 0)) return 'session';
  return 'unknown';
}

/**
 * Origin only. The camera id is appended by this server, so a full snapshot
 * URL in the env var cannot be used to aim the proxy somewhere else.
 */
export function cameraApiBase(raw: string | undefined): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return url.origin;
}

export function upstreamCameraPath(id: string, mode: 'snapshot' | 'stream'): string {
  return mode === 'stream'
    ? `/api/camera/stream/${id}`
    : `/api/camera/snapshot/${id}`;
}

export function upstreamCameraUrl(
  baseRaw: string | undefined,
  id: string,
  mode: 'snapshot' | 'stream',
): string | null {
  const base = cameraApiBase(baseRaw);
  const tile = allowedCameraById(id);
  if (!base || !tile) return null;
  return `${base}${upstreamCameraPath(tile.id, mode)}`;
}

export function upstreamCamerasUrl(baseRaw: string | undefined): string | null {
  const base = cameraApiBase(baseRaw);
  if (!base) return null;
  return `${base}/api/cameras`;
}

const LIST_KEYS = ['cameras', 'items', 'results', 'data'] as const;
const NEST_KEYS = ['data', 'result', 'payload', 'cameras'] as const;
const ID_KEYS = ['id', 'cameraId', 'camera_id', 'slug', 'key'] as const;
const NAME_KEYS = ['name', 'label', 'title'] as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/**
 * A map keyed by camera id, or whose values carry an id field.
 * Mixed in other stores: disallowed ids are dropped later, not here.
 * Returns null when the object is not a camera map (so `{ data: { cameras: [] } }`
 * still falls through to the nested list).
 */
function asCameraMap(value: unknown): unknown[] | null {
  const record = asRecord(value);
  if (!record) return null;
  const keys = Object.keys(record);
  if (keys.length === 0) return [];
  const entries: { key: string; inner: Record<string, unknown> }[] = [];
  for (const key of keys) {
    if (record[key] == null) {
      entries.push({ key, inner: {} });
      continue;
    }
    const inner = asRecord(record[key]);
    if (!inner) return null;
    entries.push({ key, inner });
  }
  const looksLikeCameras = entries.some(entry => {
    const id = pickString(entry.inner, ID_KEYS) || entry.key;
    return id.trim().length > 0 && (allowedCameraById(id) !== null || pickString(entry.inner, ID_KEYS).length > 0);
  });
  if (!looksLikeCameras) return null;
  return entries.map(entry => {
    const id = pickString(entry.inner, ID_KEYS) || entry.key;
    return { ...entry.inner, id };
  });
}

/**
 * Find the camera array without assuming one wrapper.
 * Accepts a bare array, `{ cameras|items|results|data: [] }`, a nested
 * `data.cameras` list, or a map keyed by camera id. Returns null when no
 * list shape is present (so the caller can fall back instead of showing nothing).
 */
export function extractCameraArray(body: unknown): unknown[] | null {
  if (Array.isArray(body)) return body;
  const record = asRecord(body);
  if (!record) return null;
  for (const key of LIST_KEYS) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
    const mapped = asCameraMap(record[key]);
    if (mapped) return mapped;
  }
  for (const key of NEST_KEYS) {
    const nested = asRecord(record[key]);
    if (!nested) continue;
    for (const inner of ['cameras', 'items', 'results'] as const) {
      if (Array.isArray(nested[inner])) return nested[inner] as unknown[];
      const mapped = asCameraMap(nested[inner]);
      if (mapped) return mapped;
    }
  }
  return asCameraMap(body);
}

function tileFromUnknown(item: unknown): { tile: CameraTile | null; sawId: boolean } {
  if (typeof item === 'string') {
    return { tile: allowedCameraById(item), sawId: item.trim().length > 0 };
  }
  const record = asRecord(item);
  if (!record) return { tile: null, sawId: false };
  const id = pickString(record, ID_KEYS);
  if (!id) return { tile: null, sawId: false };
  const allowed = allowedCameraById(id);
  if (!allowed) return { tile: null, sawId: true };
  const name = cleanCameraName(pickString(record, NAME_KEYS));
  return {
    tile: { id: allowed.id, storeId: allowed.storeId, name: name || allowed.name },
    sawId: true,
  };
}

/**
 * Turn an upstream `/api/cameras` body into allowlisted tiles.
 * `status` and any other extra fields are ignored: the service has reported
 * offline while the feed still worked. An unrecognized body is `{ ok: false }`
 * so the tile can fall back to CAMERA_TILES.
 */
export function camerasFromUpstream(body: unknown): { ok: true; cameras: CameraTile[] } | { ok: false } {
  const list = extractCameraArray(body);
  if (!list) return { ok: false };
  const cameras: CameraTile[] = [];
  const seen = new Set<string>();
  let sawId = false;
  for (const item of list) {
    const parsed = tileFromUnknown(item);
    if (parsed.sawId) sawId = true;
    if (!parsed.tile || seen.has(parsed.tile.id)) continue;
    seen.add(parsed.tile.id);
    cameras.push(parsed.tile);
  }
  if (list.length > 0 && !sawId) return { ok: false };
  return { ok: true, cameras };
}

/**
 * Shared upstream token. Sent only when CAMERA_API_TOKEN is non-empty.
 * CAMERA_API_AUTH_HEADER picks the header. Unset or "Authorization" sends
 * `Authorization: Bearer <token>`. Any other name sends the token as the raw value.
 */
export function upstreamAuthHeaders(env: {
  token?: string;
  headerName?: string;
}): Record<string, string> {
  const token = (env.token || '').trim();
  if (!token) return {};
  const name = (env.headerName || '').trim();
  if (!name || name.toLowerCase() === 'authorization') {
    const value = /^bearer\s+/i.test(token) ? token : `Bearer ${token}`;
    return { Authorization: value };
  }
  if (name.toLowerCase() === 'host' || name.toLowerCase() === 'content-length') return {};
  return { [name]: token };
}

export function assessDirectoryUser(
  user: UserRecord | null,
  claims: { id?: string; email?: string; role?: string },
): CameraAccess {
  // A successful directory read that does not contain this person is a deny.
  // Deletion and demotion take effect on the next request (warm cache is a few minutes).
  if (!user) return { ok: false, status: 403, error: 'forbidden' };
  if (user.active === false) return { ok: false, status: 403, error: 'forbidden' };
  if (!roleCanViewCamera(user.role)) return { ok: false, status: 403, error: 'forbidden' };
  return {
    ok: true,
    principal: {
      id: user.id || claims.id || '',
      email: (user.email || claims.email || '').trim().toLowerCase(),
      role: user.role || '',
    },
  };
}

/**
 * directory === undefined means the user list could not be read.
 * A signed manager claim still gets in so a Firestore blip does not take the tile down.
 * directory === null means we looked and this person is not on the list.
 */
export function resolvePrincipal(
  claims: { id?: string; email?: string; role?: string },
  directory: UserRecord | null | undefined,
): CameraAccess {
  if (directory === undefined) {
    if (!roleCanViewCamera(claims.role)) return { ok: false, status: 403, error: 'forbidden' };
    return {
      ok: true,
      principal: {
        id: claims.id || '',
        email: (claims.email || '').trim().toLowerCase(),
        role: claims.role || '',
      },
    };
  }
  return assessDirectoryUser(directory, claims);
}

export async function loginCameraUser(
  email: string,
  password: string,
  users: UserRecord[],
): Promise<{ ok: true; user: UserRecord } | { ok: false; status: 401 | 403; error: 'unauthorized' | 'forbidden' }> {
  const needle = email.trim().toLowerCase();
  const user = (users || []).find(row => (row.email || '').trim().toLowerCase() === needle) || null;
  if (!user || !user.password || !password) return { ok: false, status: 401, error: 'unauthorized' };
  const match = await verifyPassword(password, user.password);
  if (!match) return { ok: false, status: 401, error: 'unauthorized' };
  if (user.active === false) return { ok: false, status: 403, error: 'forbidden' };
  if (!roleCanViewCamera(user.role)) return { ok: false, status: 403, error: 'forbidden' };
  return { ok: true, user };
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
    const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function timingSafeEqualText(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  const length = Math.max(left.length, right.length);
  let diff = left.length === right.length ? 0 : 1;
  for (let i = 0; i < length; i++) {
    diff |= (left[i] || 0) ^ (right[i] || 0);
  }
  return diff === 0;
}

async function hmacSha256(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  return bytesToBase64Url(new Uint8Array(sig));
}

export async function signCameraSession(
  claims: { sub: string; email: string; role: string },
  secret: string,
  now = Date.now(),
): Promise<{ token: string; expiresAt: number }> {
  if (!secret) throw new Error('camera session secret is empty');
  const expiresAt = now + SESSION_TTL_MS;
  const payload: CameraSessionClaims = {
    sub: claims.sub,
    email: claims.email.trim().toLowerCase(),
    role: claims.role,
    exp: expiresAt,
  };
  const body = bytesToBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256(body, secret);
  return { token: `${body}.${sig}`, expiresAt };
}

/**
 * graceMs is only for exchanging a recently expired session for a new one.
 * Image and stream checks call this with no grace, so an expired token
 * cannot pull a frame.
 */
export async function verifyCameraSession(
  token: string,
  secret: string | undefined,
  now = Date.now(),
  options?: { graceMs?: number },
): Promise<{ ok: true; claims: CameraSessionClaims } | { ok: false; error: 'unauthorized' | 'not-configured' }> {
  if (!secret) return { ok: false, error: 'not-configured' };
  if (!token || token.length > SESSION_TOKEN_MAX || bearerKind(token) !== 'session') {
    return { ok: false, error: 'unauthorized' };
  }
  const [body, sig] = token.split('.');
  const expected = await hmacSha256(body, secret);
  if (!timingSafeEqualText(sig, expected)) return { ok: false, error: 'unauthorized' };
  const raw = base64UrlToBytes(body);
  if (!raw) return { ok: false, error: 'unauthorized' };
  let parsed: CameraSessionClaims;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw)) as CameraSessionClaims;
  } catch {
    return { ok: false, error: 'unauthorized' };
  }
  if (!parsed || typeof parsed.exp !== 'number' || typeof parsed.email !== 'string' || typeof parsed.role !== 'string') {
    return { ok: false, error: 'unauthorized' };
  }
  const grace = options?.graceMs ?? 0;
  if (!Number.isFinite(grace) || grace < 0 || grace > SESSION_REFRESH_GRACE_MS) {
    return { ok: false, error: 'unauthorized' };
  }
  if (!parsed.email || parsed.exp + grace <= now) return { ok: false, error: 'unauthorized' };
  if (parsed.exp > now + SESSION_TTL_MS + 60_000) return { ok: false, error: 'unauthorized' };
  return { ok: true, claims: parsed };
}

export function userByEmail(users: UserRecord[], email: string): UserRecord | null {
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  return (users || []).find(row => (row.email || '').trim().toLowerCase() === needle) || null;
}
