/**
 * Authenticated proxy for store cameras.
 *
 * GET  /api/camera?mode=list
 * GET  /api/camera?id=little-elm-entry&mode=snapshot
 * GET  /api/camera?id=little-elm-entry&mode=stream
 * POST /api/camera   { email, password }  → BrewShift camera session
 * POST /api/camera   { refresh: true }
 *      Authorization: Bearer <camera session>
 *      Slides that session forward. No password. Role and active are
 *      re-checked. A session that expired inside the renewal window still
 *      qualifies. Image routes keep requiring an unexpired token.
 *
 * The browser never sees the upstream host. mode=list reads GET /api/cameras
 * and returns allowlisted tiles (cached about 60s). Snapshot and stream ids
 * must match the prefix allowlist in utils/cameraTiles.ts. An arbitrary id
 * is never forwarded. The upstream status field is ignored (it reports
 * offline while the feed works). A stream 503 (viewer cap) is passed through
 * so the tile can fall back to snapshots.
 *
 * Auth, first match:
 *   1. Authorization: Bearer <Firebase ID token>
 *      Verified with firebase-admin when FIREBASE_SERVICE_ACCOUNT_JSON (or
 *      GOOGLE_APPLICATION_CREDENTIALS) is set. Otherwise Identity Toolkit
 *      accounts:lookup with the public web API key already used by this app.
 *   2. Authorization: Bearer <BrewShift camera session>
 *      Minted by POST after the same password check as login, then renewed
 *      by POST { refresh: true } while the person stays a manager or admin.
 *      Signed with CAMERA_SESSION_SECRET. This is the path while
 *      VITE_FIREBASE_AUTH_ENABLED is off (today's production login).
 *
 * The login saved on a store PC is the email in localStorage
 * (boundaries_session_email). That string is not a bearer, and this route
 * does not accept it: with enforcement off, the staff list is world-readable,
 * so an email by itself does not prove anyone logged in. Production login
 * also does not create a Firebase ID token while the auth flag is off, so
 * FIREBASE_SERVICE_ACCOUNT_JSON is not what lets an already-open login see
 * cameras. The camera session minted from the password is. Login mints it,
 * and the open app renews it, so a manager does not type the password again.
 *
 * Role is MANAGER or ADMIN, re-read from Firestore at most every few minutes.
 * Active: false is rejected.
 *
 * Env (Vercel, server only — never VITE_):
 *   CAMERA_API_BASE_URL       required. https origin, no path. Example:
 *                             https://cameras.boundariescoffee.com
 *   CAMERA_API_TOKEN          optional. Sent upstream only when non-empty.
 *   CAMERA_API_AUTH_HEADER    optional header name for that token.
 *                             Unset → Authorization: Bearer <token>.
 *                             Any other name → the raw token is the header value.
 *   CAMERA_SESSION_SECRET     required for the legacy login session above.
 *                             openssl rand -base64 32
 *   FIREBASE_SERVICE_ACCOUNT_JSON   optional. Stronger Firebase token checks.
 *   AUTH_ORG_ID / LOGBOOK_EXPORT_ORG_ID   optional. Default org-boundaries.
 *
 * Live MJPEG is capped under the function maxDuration. The tile reconnects
 * until its own few-minute window ends, then returns to snapshots. If the
 * platform buffers the body, the tile sees no frames and falls back.
 */

import { createHash } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { mergeUserRecords, type UserRecord } from '../utils/userRecords.js';
import { allowedCameraById, type CameraTile } from '../utils/cameraTiles.js';
import {
  CAMERA_LIST_CACHE_MS,
  LIST_TIMEOUT_MS,
  MAX_CAMERA_LIST_BYTES,
  MAX_SNAPSHOT_BYTES,
  ROLE_CACHE_MS,
  SESSION_REFRESH_GRACE_MS,
  SNAPSHOT_TIMEOUT_MS,
  STREAM_BUDGET_MS,
} from '../utils/cameraTiming.js';
import {
  bearerKind,
  camerasFromUpstream,
  firstQuery,
  headerValue,
  loginCameraUser,
  readBearer,
  resolvePrincipal,
  signCameraSession,
  upstreamAuthHeaders,
  upstreamCameraUrl,
  upstreamCamerasUrl,
  userByEmail,
  verifyCameraSession,
  type CameraAccess,
} from '../utils/cameraFeed.js';
import { loadServiceAccountFromEnv } from '../utils/firebaseAdminApp.js';

export const config = { maxDuration: 60 };

const PROJECT_ID = 'boundaries-logbook-app';
const FIREBASE_WEB_API_KEY = 'AIzaSyDbOuTQGRW2LtQUpRFHmcXj782Zp4tEKvQ';

export interface FirebaseIdentity {
  uid: string;
  email: string;
  role?: string;
}

export interface CameraDeps {
  now: () => number;
  fetch: typeof fetch;
  signal?: AbortSignal;
  env: {
    baseUrl?: string;
    token?: string;
    headerName?: string;
    sessionSecret?: string;
    orgId?: string;
    firebaseApiKey?: string;
  };
  loadDirectory: () => Promise<UserRecord[]>;
  verifyFirebase: (idToken: string) => Promise<FirebaseIdentity | null>;
}

export type CameraResult =
  | { kind: 'json'; status: number; body: Record<string, unknown>; headers?: Record<string, string> }
  | { kind: 'jpeg'; status: number; body: Uint8Array; headers: Record<string, string> }
  | { kind: 'stream'; status: number; contentType: string; body: ReadableStream<Uint8Array>; headers: Record<string, string> };

type FetchLike = typeof fetch;

function json(status: number, error: string, extra?: Record<string, unknown>): CameraResult {
  return { kind: 'json', status, body: { error, ...extra }, headers: { 'Cache-Control': 'no-store' } };
}

export function decodeFirestoreValue(value: any): any {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue?.values || []).map(decodeFirestoreValue);
  if ('mapValue' in value) {
    const fields = value.mapValue?.fields || {};
    return Object.fromEntries(Object.entries(fields).map(([key, inner]) => [key, decodeFirestoreValue(inner)]));
  }
  return null;
}

export function userFromFirestoreFields(fields: Record<string, unknown> | undefined, docName?: string): UserRecord {
  const data = decodeFirestoreValue({ mapValue: { fields: fields || {} } }) as UserRecord;
  if (!data.id && docName) {
    const id = docName.split('/').pop();
    if (id && id !== 'users') data.id = id;
  }
  return data || {};
}

export function usersFromArrayDocument(body: unknown): UserRecord[] {
  const fields = (body as { fields?: { data?: unknown } } | null)?.fields;
  const data = decodeFirestoreValue(fields?.data);
  return Array.isArray(data) ? data as UserRecord[] : [];
}

export function usersFromCollectionPage(body: unknown): { users: UserRecord[]; nextPageToken: string } {
  const page = body as { documents?: { name?: string; fields?: Record<string, unknown> }[]; nextPageToken?: string } | null;
  const users = (page?.documents || []).map(doc => userFromFirestoreFields(doc.fields, doc.name));
  return { users, nextPageToken: page?.nextPageToken || '' };
}

export function identityFromLookup(body: unknown): FirebaseIdentity | null {
  const users = (body as { users?: Record<string, unknown>[] } | null)?.users;
  const user = users && users[0];
  if (!user) return null;
  const email = typeof user.email === 'string' ? user.email : '';
  const uid = typeof user.localId === 'string' ? user.localId : '';
  if (!email || !uid) return null;
  let role: string | undefined;
  if (typeof user.customAttributes === 'string' && user.customAttributes) {
    try {
      const claims = JSON.parse(user.customAttributes) as { role?: unknown };
      if (typeof claims.role === 'string') role = claims.role;
    } catch {
      role = undefined;
    }
  }
  return { uid, email, role };
}

export function firebaseLookupUrl(apiKey: string): string {
  return `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`;
}

export async function verifyFirebaseWithLookup(
  idToken: string,
  apiKey: string,
  fetchImpl: FetchLike,
): Promise<FirebaseIdentity | null> {
  const response = await fetchImpl(firebaseLookupUrl(apiKey), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken }),
  });
  if (!response.ok) return null;
  return identityFromLookup(await response.json());
}

export async function loadDirectoryUsers(
  fetchImpl: FetchLike,
  orgId: string,
  apiKey: string,
): Promise<UserRecord[]> {
  const root = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents/organizations/${encodeURIComponent(orgId)}`;
  const key = `key=${encodeURIComponent(apiKey)}`;
  const arrayUrl = `${root}/data/users?${key}`;
  let collectionUrl = `${root}/users?pageSize=300&${key}`;
  const [arrayResult, collectionResult] = await Promise.all([
    fetchImpl(arrayUrl).then(async response => ({ ok: response.ok, status: response.status, body: response.ok ? await response.json() : null })),
    (async () => {
      const users: UserRecord[] = [];
      let pages = 0;
      let url = collectionUrl;
      let ok = false;
      while (url && pages < 5) {
        pages += 1;
        const response = await fetchImpl(url);
        if (!response.ok) return { ok: false, users };
        ok = true;
        const page = usersFromCollectionPage(await response.json());
        users.push(...page.users);
        url = page.nextPageToken
          ? `${root}/users?pageSize=300&pageToken=${encodeURIComponent(page.nextPageToken)}&${key}`
          : '';
      }
      return { ok, users };
    })(),
  ]);
  if (!arrayResult.ok && !collectionResult.ok) {
    throw new Error('user directory unavailable');
  }
  const fromArray = arrayResult.ok ? usersFromArrayDocument(arrayResult.body) : [];
  const fromDocs = collectionResult.ok ? collectionResult.users : [];
  return mergeUserRecords(fromArray, fromDocs);
}

async function authorize(
  authorization: string | undefined,
  deps: CameraDeps,
): Promise<CameraAccess | { ok: false; status: 401; error: 'unauthorized' }> {
  const token = readBearer(authorization);
  if (!token) return { ok: false, status: 401, error: 'unauthorized' };
  const kind = bearerKind(token);
  let claims: { id?: string; email?: string; role?: string } | null = null;

  if (kind === 'session') {
    const session = await verifyCameraSession(token, deps.env.sessionSecret, deps.now());
    if (!session.ok) return { ok: false, status: 401, error: 'unauthorized' };
    claims = { id: session.claims.sub, email: session.claims.email, role: session.claims.role };
  } else if (kind === 'firebase') {
    const identity = await deps.verifyFirebase(token);
    if (!identity?.email) return { ok: false, status: 401, error: 'unauthorized' };
    claims = { id: identity.uid, email: identity.email, role: identity.role };
  } else {
    return { ok: false, status: 401, error: 'unauthorized' };
  }

  let directory: UserRecord | null | undefined;
  try {
    const users = await deps.loadDirectory();
    directory = userByEmail(users, claims.email || '');
  } catch (error) {
    console.error('[camera] directory read failed', error instanceof Error ? error.message : 'unknown');
    directory = undefined;
  }
  return resolvePrincipal(claims, directory);
}

function upstreamHeaders(deps: CameraDeps, accept: string): Record<string, string> {
  return {
    Accept: accept,
    ...upstreamAuthHeaders({ token: deps.env.token, headerName: deps.env.headerName }),
  };
}

async function proxySnapshot(id: string, deps: CameraDeps): Promise<CameraResult> {
  const url = upstreamCameraUrl(deps.env.baseUrl, id, 'snapshot');
  if (!url) return json(503, 'camera not configured');
  const timeout = AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: upstreamHeaders(deps, 'image/jpeg'),
      signal,
    });
  } catch (error) {
    console.error('[camera] snapshot request failed', error instanceof Error ? error.name : 'unknown');
    return json(502, 'camera offline');
  }
  if (response.status >= 300 && response.status < 400) return json(502, 'camera offline');
  if (!response.ok) {
    console.error('[camera] snapshot upstream status', response.status);
    return json(502, 'camera offline');
  }
  const type = response.headers.get('content-type') || '';
  if (type && !type.toLowerCase().includes('image/jpeg') && !type.toLowerCase().includes('image/jpg')) {
    return json(502, 'camera offline');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 3 || bytes.length > MAX_SNAPSHOT_BYTES) return json(502, 'camera offline');
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return json(502, 'camera offline');
  return {
    kind: 'jpeg',
    status: 200,
    body: bytes,
    headers: {
      'Content-Type': 'image/jpeg',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  };
}

async function proxyStream(id: string, deps: CameraDeps): Promise<CameraResult> {
  const url = upstreamCameraUrl(deps.env.baseUrl, id, 'stream');
  if (!url) return json(503, 'camera not configured');
  const signal = deps.signal || AbortSignal.timeout(STREAM_BUDGET_MS);
  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: upstreamHeaders(deps, 'multipart/x-mixed-replace'),
      signal,
    });
  } catch (error) {
    console.error('[camera] stream request failed', error instanceof Error ? error.name : 'unknown');
    return json(502, 'camera offline');
  }
  if (response.status >= 300 && response.status < 400) return json(502, 'camera offline');
  if (response.status === 503) {
    try { await response.body?.cancel(); } catch { /* already closed */ }
    return json(503, 'camera busy');
  }
  if (!response.ok || !response.body) {
    console.error('[camera] stream upstream status', response.status);
    return json(502, 'camera offline');
  }
  const contentType = response.headers.get('content-type') || 'multipart/x-mixed-replace; boundary=myboundary';
  if (!contentType.toLowerCase().includes('multipart/x-mixed-replace')) {
    return json(502, 'camera offline');
  }
  return {
    kind: 'stream',
    status: 200,
    contentType,
    body: response.body,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'private, no-store, no-transform',
      'X-Accel-Buffering': 'no',
      'X-Camera-Stream-Budget-Ms': String(STREAM_BUDGET_MS),
    },
  };
}

function readBody(body: unknown): { email: string; password: string } | null {
  const source = typeof body === 'string' ? safeJson(body) : body;
  if (!source || typeof source !== 'object') return null;
  const record = source as { email?: unknown; password?: unknown };
  const email = typeof record.email === 'string' ? record.email.trim() : '';
  const password = typeof record.password === 'string' ? record.password : '';
  if (!email || email.length > 200 || !password || password.length > 200) return null;
  return { email, password };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isRefreshBody(body: unknown): boolean {
  const source = typeof body === 'string' ? safeJson(body) : body;
  if (!source || typeof source !== 'object') return false;
  return (source as { refresh?: unknown }).refresh === true;
}

/** New camera session from one the server already signed. Password is not involved. */
async function renewCameraSession(
  authorization: string | undefined,
  deps: CameraDeps,
): Promise<CameraResult> {
  if (!deps.env.sessionSecret) return json(503, 'camera sign-in not configured');
  const token = readBearer(authorization);
  if (!token) return json(401, 'unauthorized');
  const session = await verifyCameraSession(token, deps.env.sessionSecret, deps.now(), {
    graceMs: SESSION_REFRESH_GRACE_MS,
  });
  if (!session.ok) return json(401, 'unauthorized');

  let directory: UserRecord | null | undefined;
  try {
    const users = await deps.loadDirectory();
    directory = userByEmail(users, session.claims.email);
  } catch (error) {
    console.error('[camera] directory read failed', error instanceof Error ? error.message : 'unknown');
    directory = undefined;
  }
  const access = resolvePrincipal(
    { id: session.claims.sub, email: session.claims.email, role: session.claims.role },
    directory,
  );
  if (!access.ok) return json(access.status, access.error);

  const signed = await signCameraSession(
    {
      sub: access.principal.id,
      email: access.principal.email,
      role: access.principal.role,
    },
    deps.env.sessionSecret,
    deps.now(),
  );
  return {
    kind: 'json',
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    body: {
      token: signed.token,
      expiresAt: signed.expiresAt,
      role: access.principal.role,
      email: access.principal.email,
    },
  };
}

export async function handleCamera(
  input: {
    method: string;
    query: Record<string, unknown>;
    authorization?: string;
    body?: unknown;
  },
  deps: CameraDeps,
): Promise<CameraResult> {
  const method = (input.method || 'GET').toUpperCase();

  if (method === 'POST') {
    if (!deps.env.sessionSecret) return json(503, 'camera sign-in not configured');
    const creds = readBody(input.body);
    if (!creds) {
      if (isRefreshBody(input.body)) return renewCameraSession(input.authorization, deps);
      return json(400, 'email and password are required');
    }
    let users: UserRecord[];
    try {
      users = await deps.loadDirectory();
    } catch (error) {
      console.error('[camera] directory read failed', error instanceof Error ? error.message : 'unknown');
      return json(503, 'camera sign-in not configured');
    }
    const login = await loginCameraUser(creds.email, creds.password, users);
    if (login.ok === false) return json(login.status, login.error);
    const signed = await signCameraSession(
      {
        sub: login.user.id || '',
        email: login.user.email || creds.email,
        role: login.user.role || '',
      },
      deps.env.sessionSecret,
      deps.now(),
    );
    return {
      kind: 'json',
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
      body: { token: signed.token, expiresAt: signed.expiresAt, role: login.user.role },
    };
  }

  if (method !== 'GET') return json(405, 'method not allowed');

  const access = await authorize(input.authorization, deps);
  if (access.ok === false) return json(access.status, access.error);

  const modeRaw = firstQuery(input.query.mode).toLowerCase() || 'snapshot';
  if (modeRaw === 'list') return listCameras(deps);
  if (modeRaw !== 'snapshot' && modeRaw !== 'stream') return json(400, 'not found');
  const tile = allowedCameraById(firstQuery(input.query.id));
  if (!tile) return json(404, 'not found');

  if (modeRaw === 'stream') return proxyStream(tile.id, deps);
  return proxySnapshot(tile.id, deps);
}

let cameraListCache: { at: number; origin: string; cameras: CameraTile[] } | null = null;

export function clearCameraListCache(): void {
  cameraListCache = null;
}

function listCacheHit(origin: string, now: number): CameraTile[] | null {
  if (!cameraListCache || cameraListCache.origin !== origin) return null;
  if (now < cameraListCache.at || now - cameraListCache.at >= CAMERA_LIST_CACHE_MS) return null;
  return cameraListCache.cameras;
}

async function listCameras(deps: CameraDeps): Promise<CameraResult> {
  const url = upstreamCamerasUrl(deps.env.baseUrl);
  if (!url) return json(503, 'camera not configured');
  const origin = new URL(url).origin;
  const now = deps.now();
  const cached = listCacheHit(origin, now);
  if (cached) {
    return { kind: 'json', status: 200, headers: { 'Cache-Control': 'private, max-age=60' }, body: { cameras: cached } };
  }

  const timeout = AbortSignal.timeout(LIST_TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
  let response: Response;
  try {
    response = await deps.fetch(url, {
      method: 'GET',
      redirect: 'manual',
      headers: upstreamHeaders(deps, 'application/json'),
      signal,
    });
  } catch (error) {
    console.error('[camera] list request failed', error instanceof Error ? error.name : 'unknown');
    return json(502, 'camera offline');
  }
  if (response.status >= 300 && response.status < 400) return json(502, 'camera offline');
  if (!response.ok) {
    console.error('[camera] list upstream status', response.status);
    return json(502, 'camera offline');
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_CAMERA_LIST_BYTES) return json(502, 'camera offline');
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json(502, 'camera offline');
  }
  const cameras = camerasFromUpstream(parsed);
  if (!cameras.ok) {
    console.error('[camera] list body was not a camera list');
    return json(502, 'camera offline');
  }
  cameraListCache = { at: now, origin, cameras: cameras.cameras };
  return {
    kind: 'json',
    status: 200,
    headers: { 'Cache-Control': 'private, max-age=60' },
    body: { cameras: cameras.cameras },
  };
}

let directoryCache: { at: number; users: UserRecord[] } | null = null;
const firebaseIdentityCache = new Map<string, { at: number; identity: FirebaseIdentity }>();

export async function authorizeCameraRequest(
  authorization: string | undefined,
  deps: CameraDeps,
): Promise<CameraAccess | { ok: false; status: 401; error: 'unauthorized' }> {
  return authorize(authorization, deps);
}

export function cameraProductionDeps(signal?: AbortSignal): CameraDeps {
  return productionDeps(signal);
}

export function clearDirectoryCache(): void {
  directoryCache = null;
  firebaseIdentityCache.clear();
  cameraListCache = null;
}

function tokenCacheKey(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

async function cachedDirectory(orgId: string, apiKey: string): Promise<UserRecord[]> {
  const now = Date.now();
  if (directoryCache && now - directoryCache.at < ROLE_CACHE_MS) return directoryCache.users;
  const users = await loadDirectoryUsers(fetch, orgId, apiKey);
  directoryCache = { at: now, users };
  return users;
}

async function verifyFirebaseProduction(idToken: string, apiKey: string): Promise<FirebaseIdentity | null> {
  const cacheKey = tokenCacheKey(idToken);
  const cached = firebaseIdentityCache.get(cacheKey);
  if (cached && Date.now() - cached.at < ROLE_CACHE_MS) return cached.identity;

  const identity = await verifyFirebaseUncached(idToken, apiKey);
  if (identity) {
    firebaseIdentityCache.set(cacheKey, { at: Date.now(), identity });
    if (firebaseIdentityCache.size > 100) {
      const oldest = firebaseIdentityCache.keys().next().value;
      if (oldest) firebaseIdentityCache.delete(oldest);
    }
  }
  return identity;
}

async function verifyFirebaseUncached(idToken: string, apiKey: string): Promise<FirebaseIdentity | null> {
  const account = loadServiceAccountFromEnv();
  if (account) {
    const imported: any = await import('firebase-admin');
    const admin = imported?.apps ? imported : imported?.default;
    const existing = admin.apps.find((app: { name?: string } | null) => app?.name === 'camera-feed');
    const app = existing || admin.initializeApp({
      credential: admin.credential.cert(account as any),
      projectId: account.project_id || PROJECT_ID,
    }, 'camera-feed');
    try {
      const decoded = await admin.auth(app).verifyIdToken(idToken);
      const role = (decoded as { role?: unknown }).role;
      return {
        uid: decoded.uid,
        email: decoded.email || '',
        role: typeof role === 'string' ? role : undefined,
      };
    } catch {
      return null;
    }
  }
  return verifyFirebaseWithLookup(idToken, apiKey, fetch);
}

function productionDeps(signal?: AbortSignal): CameraDeps {
  const orgId = process.env.AUTH_ORG_ID || process.env.LOGBOOK_EXPORT_ORG_ID || 'org-boundaries';
  const apiKey = process.env.FIREBASE_WEB_API_KEY || FIREBASE_WEB_API_KEY;
  return {
    now: () => Date.now(),
    fetch,
    signal,
    env: {
      baseUrl: process.env.CAMERA_API_BASE_URL,
      token: process.env.CAMERA_API_TOKEN,
      headerName: process.env.CAMERA_API_AUTH_HEADER,
      sessionSecret: process.env.CAMERA_SESSION_SECRET,
      orgId,
      firebaseApiKey: apiKey,
    },
    loadDirectory: () => cachedDirectory(orgId, apiKey),
    verifyFirebase: token => verifyFirebaseProduction(token, apiKey),
  };
}

export async function writeCameraResult(res: VercelResponse, result: CameraResult): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  if (result.kind === 'json') {
    if (result.status === 405) res.setHeader('Allow', 'GET, POST');
    res.status(result.status).json(result.body);
    return;
  }
  if (result.kind === 'jpeg') {
    for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
    res.status(result.status).send(Buffer.from(result.body));
    return;
  }
  for (const [key, value] of Object.entries(result.headers)) res.setHeader(key, value);
  res.status(result.status);
  const reader = result.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        const ok = res.write(Buffer.from(value));
        if (!ok) await new Promise<void>(resolve => res.once('drain', resolve));
      }
    }
  } catch (error) {
    console.error('[camera] stream ended', error instanceof Error ? error.name : 'unknown');
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
    res.end();
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const controller = new AbortController();
  const budget = setTimeout(() => controller.abort(), STREAM_BUDGET_MS);
  const onClose = () => controller.abort();
  req.on('close', onClose);
  try {
    const result = await handleCamera({
      method: req.method || 'GET',
      query: (req.query || {}) as Record<string, unknown>,
      authorization: headerValue(req.headers.authorization),
      body: req.body,
    }, productionDeps(controller.signal));
    await writeCameraResult(res, result);
  } catch (error) {
    console.error('[camera] failed', error instanceof Error ? error.message : 'unknown');
    if (!res.headersSent) {
      res.status(500).json({ error: 'camera offline' });
    } else {
      res.end();
    }
  } finally {
    clearTimeout(budget);
    req.off?.('close', onClose);
  }
}
