/**
 * Server-side camera proxy helpers. Safe to import from api/camera.ts and tests.
 * Do not import this from React — it has no upstream host, but it does session
 * signing and password checks that belong on the server.
 */

import { verifyPassword } from './passwordUtils.js';
import { cameraTileById, roleCanViewCamera } from './cameraTiles.js';
import { SESSION_TTL_MS } from './cameraTiming.js';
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
  const tile = cameraTileById(id);
  if (!base || !tile) return null;
  return `${base}${upstreamCameraPath(tile.id, mode)}`;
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

export async function verifyCameraSession(
  token: string,
  secret: string | undefined,
  now = Date.now(),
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
  if (!parsed.email || parsed.exp <= now) return { ok: false, error: 'unauthorized' };
  if (parsed.exp > now + SESSION_TTL_MS + 60_000) return { ok: false, error: 'unauthorized' };
  return { ok: true, claims: parsed };
}

export function userByEmail(users: UserRecord[], email: string): UserRecord | null {
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  return (users || []).find(row => (row.email || '').trim().toLowerCase() === needle) || null;
}
