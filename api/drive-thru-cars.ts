/**
 * Manager drive-thru report: camera visits matched to Little Elm Toast checks.
 *
 * GET /api/drive-thru-cars?date=YYYY-MM-DD&storeId=store-elm&refresh=1
 *
 * Auth is the same bearer as /api/camera (Firebase ID token or BrewShift
 * camera session). MANAGER and ADMIN only.
 *
 * Tokens stay on the server. Visits are re-read on every request because
 * rows change after they first appear. Lane checks (not raw orders) are
 * remembered in this process for about 45 seconds so a refresh does not
 * immediately 429. Nothing is written to Firestore.
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authorizeCameraRequest, cameraProductionDeps } from './camera.js';
import { cameraApiBase, firstQuery, headerValue, upstreamAuthHeaders, type CameraAccess } from '../utils/cameraFeed.js';
import { matchDriveThru, type CameraVisit, type LaneCheck } from '../utils/driveThruMatch.js';
import { driveThruStoreById, type DriveThruStore } from '../utils/driveThruStores.js';
import { chicagoDayWindow, chicagoIsoDate } from '../utils/driveThruTime.js';
import { diningNamesFromPayload, laneChecksFromOrders } from '../utils/driveThruToast.js';
import { visitsFromPayload } from '../utils/driveThruVisits.js';

export const config = { maxDuration: 60 };

const TOAST_API = 'https://ws-api.toasttab.com';
const ORDER_CACHE_MS = 45_000;
const DINING_CACHE_MS = 6 * 60 * 60 * 1000;
const TOAST_GAP_MS = 200;

export interface DriveThruDeps {
  now: () => number;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  env: {
    cameraBaseUrl?: string;
    cameraToken?: string;
    cameraHeaderName?: string;
    toastClientId?: string;
    toastClientSecret?: string;
    littleElmGuid?: string;
  };
  authorize: (authorization: string | undefined) => Promise<CameraAccess>;
}

class DriveThruError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

let tokenCache: { token: string; expires: number } | null = null;
let diningCache: { key: string; at: number; names: Map<string, string> } | null = null;
let checkCache: { key: string; at: number; checks: LaneCheck[] } | null = null;

export function clearDriveThruCaches(): void {
  tokenCache = null;
  diningCache = null;
  checkCache = null;
}

function restaurantGuid(store: DriveThruStore, env: DriveThruDeps['env']): string {
  if (store.toastLocation === 'littleelm') return (env.littleElmGuid || '').trim();
  return '';
}

async function fetchVisits(deps: DriveThruDeps, since: string, until: string): Promise<CameraVisit[]> {
  const base = cameraApiBase(deps.env.cameraBaseUrl);
  const token = (deps.env.cameraToken || '').trim();
  if (!base || !token) throw new DriveThruError(503, 'Drive-thru cameras are not configured');
  const headers = {
    Accept: 'application/json',
    ...upstreamAuthHeaders({ token, headerName: deps.env.cameraHeaderName }),
  };
  const visits: CameraVisit[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  for (let page = 0; page < 10; page++) {
    const url = new URL('/visits', base);
    url.searchParams.set('since', since);
    url.searchParams.set('until', until);
    url.searchParams.set('limit', '2000');
    if (cursor) url.searchParams.set('cursor', cursor);
    let response: Response;
    try {
      response = await deps.fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      console.error('[drive-thru] visits request failed', error instanceof Error ? error.name : 'unknown');
      throw new DriveThruError(502, 'Camera visits are unavailable');
    }
    if (!response.ok) {
      console.error('[drive-thru] visits upstream status', response.status);
      try { await response.text(); } catch { /* ignore */ }
      throw new DriveThruError(502, 'Camera visits are unavailable');
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new DriveThruError(502, 'Camera visits are unavailable');
    }
    const parsed = visitsFromPayload(body);
    if (!parsed) throw new DriveThruError(502, 'Camera visits are unavailable');
    visits.push(...parsed.visits);
    if (!parsed.nextCursor || seen.has(parsed.nextCursor)) break;
    seen.add(parsed.nextCursor);
    cursor = parsed.nextCursor;
  }
  return visits;
}

async function toastFetch(deps: DriveThruDeps, url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  let lastStatus = 0;
  for (let attempt = 0; attempt < 5; attempt++) {
    await deps.sleep(attempt === 0 ? TOAST_GAP_MS : Math.min(600 * 2 ** (attempt - 1), 8_000));
    let response: Response;
    try {
      response = await deps.fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
    } catch (error) {
      console.error('[drive-thru] toast request failed', error instanceof Error ? error.name : 'unknown');
      if (attempt === 4) throw new DriveThruError(502, 'Toast is unavailable');
      continue;
    }
    if (response.ok) {
      try {
        return { status: response.status, body: await response.json() };
      } catch {
        throw new DriveThruError(502, 'Toast is unavailable');
      }
    }
    lastStatus = response.status;
    const retryAfter = Number(response.headers.get('retry-after'));
    try { await response.text(); } catch { /* drop body; it can echo request data */ }
    const retryable = response.status === 429 || response.status >= 500;
    if (!retryable || attempt === 4) break;
    if (response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
      await deps.sleep(Math.min(retryAfter * 1000, 8_000));
    }
  }
  if (lastStatus === 429) throw new DriveThruError(429, 'Toast rate limit. Try again in a minute.');
  if (lastStatus === 404) return { status: 404, body: [] };
  throw new DriveThruError(502, 'Toast is unavailable');
}

async function toastToken(deps: DriveThruDeps): Promise<string> {
  if (tokenCache && tokenCache.expires > deps.now()) return tokenCache.token;
  const clientId = (deps.env.toastClientId || '').trim();
  const clientSecret = (deps.env.toastClientSecret || '').trim();
  if (!clientId || !clientSecret) throw new DriveThruError(503, 'Toast is not configured');
  const result = await toastFetch(deps, `${TOAST_API}/authentication/v1/authentication/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ clientId, clientSecret, userAccessType: 'TOAST_MACHINE_CLIENT' }),
  });
  const record = result.body as { token?: { accessToken?: unknown }; accessToken?: unknown } | null;
  const token = typeof record?.token?.accessToken === 'string'
    ? record.token.accessToken
    : typeof record?.accessToken === 'string'
      ? record.accessToken
      : '';
  if (!token) throw new DriveThruError(502, 'Toast is unavailable');
  tokenCache = { token, expires: deps.now() + 23 * 60 * 60 * 1000 };
  return token;
}

function toastHeaders(token: string, guid: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Toast-Restaurant-External-ID': guid,
    Accept: 'application/json',
  };
}

async function diningNames(deps: DriveThruDeps, token: string, guid: string): Promise<Map<string, string>> {
  if (diningCache && diningCache.key === guid && deps.now() - diningCache.at < DINING_CACHE_MS) {
    return diningCache.names;
  }
  const result = await toastFetch(deps, `${TOAST_API}/config/v2/diningOptions`, {
    headers: toastHeaders(token, guid),
  });
  if (result.status === 404) throw new DriveThruError(502, 'Toast is unavailable');
  const names = diningNamesFromPayload(result.body);
  if (!names) throw new DriveThruError(502, 'Toast is unavailable');
  diningCache = { key: guid, at: deps.now(), names };
  return names;
}

async function ordersForDay(deps: DriveThruDeps, token: string, guid: string, businessDate: string): Promise<unknown[]> {
  const orders: unknown[] = [];
  for (let page = 1; page <= 20; page++) {
    const url = `${TOAST_API}/orders/v2/ordersBulk?businessDate=${businessDate}&pageSize=100&page=${page}`;
    const result = await toastFetch(deps, url, { headers: toastHeaders(token, guid) });
    if (result.status === 404 || !Array.isArray(result.body) || result.body.length === 0) break;
    orders.push(...result.body);
    if (result.body.length < 100) break;
  }
  return orders;
}

async function laneChecksForDay(
  deps: DriveThruDeps,
  token: string,
  guid: string,
  businessDate: string,
  refresh: boolean,
): Promise<LaneCheck[]> {
  const key = `${guid}:${businessDate}`;
  if (!refresh && checkCache && checkCache.key === key && deps.now() - checkCache.at < ORDER_CACHE_MS) {
    return checkCache.checks;
  }
  const names = await diningNames(deps, token, guid);
  const checks = laneChecksFromOrders(await ordersForDay(deps, token, guid, businessDate), names);
  checkCache = { key, at: deps.now(), checks };
  return checks;
}

export async function handleDriveThru(
  input: { method: string; query: Record<string, unknown>; authorization?: string },
  deps: DriveThruDeps,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const method = (input.method || 'GET').toUpperCase();
  if (method !== 'GET') return { status: 405, body: { error: 'method not allowed' } };

  const access = await deps.authorize(input.authorization);
  if (!access.ok) return { status: access.status, body: { error: access.error } };

  const store = driveThruStoreById(firstQuery(input.query.storeId) || 'store-elm');
  if (!store) {
    return { status: 400, body: { error: 'Drive-thru cars are only available for Little Elm right now.' } };
  }
  const guid = restaurantGuid(store, deps.env);
  if (!guid) return { status: 503, body: { error: 'Toast is not configured' } };

  const today = chicagoIsoDate(new Date(deps.now()));
  const date = firstQuery(input.query.date) || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '2024-01-01' || date > today) {
    return { status: 400, body: { error: 'Pick a business date that is today or earlier.' } };
  }
  const window = chicagoDayWindow(date);
  if (!window) return { status: 400, body: { error: 'Pick a real business date.' } };

  try {
    const refresh = firstQuery(input.query.refresh) === '1';
    const [visitRows, token] = await Promise.all([
      fetchVisits(deps, window.since, window.until),
      toastToken(deps),
    ]);
    const report = matchDriveThru({
      storeId: store.storeId,
      storeLabel: store.label,
      date,
      source: 'live',
      visits: visitRows,
      checks: await laneChecksForDay(deps, token, guid, window.businessDate, refresh),
    });
    return { status: 200, body: report as unknown as Record<string, unknown> };
  } catch (error) {
    if (error instanceof DriveThruError) return { status: error.status, body: { error: error.message } };
    console.error('[drive-thru] failed', error instanceof Error ? error.name : 'unknown');
    return { status: 500, body: { error: 'Drive-thru report failed' } };
  }
}

function productionDeps(): DriveThruDeps {
  return {
    now: () => Date.now(),
    fetch,
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    env: {
      cameraBaseUrl: process.env.CAMERA_API_BASE_URL,
      cameraToken: process.env.CAMERA_API_TOKEN,
      cameraHeaderName: process.env.CAMERA_API_AUTH_HEADER,
      toastClientId: process.env.VITE_TOAST_CLIENT_ID || process.env.TOAST_CLIENT_ID,
      toastClientSecret: process.env.VITE_TOAST_API_KEY || process.env.TOAST_CLIENT_SECRET,
      littleElmGuid: process.env.TOAST_RESTAURANT_LITTLEELM || '40980097-47ac-447d-8221-a5574db1b2f7',
    },
    authorize: authorization => authorizeCameraRequest(authorization, cameraProductionDeps()),
  };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    const result = await handleDriveThru({
      method: req.method || 'GET',
      query: (req.query || {}) as Record<string, unknown>,
      authorization: headerValue(req.headers.authorization),
    }, productionDeps());
    res.setHeader('Cache-Control', 'private, no-store');
    if (result.status === 405) res.setHeader('Allow', 'GET');
    res.status(result.status).json(result.body);
  } catch (error) {
    console.error('[drive-thru] failed', error instanceof Error ? error.name : 'unknown');
    if (!res.headersSent) res.status(500).json({ error: 'Drive-thru report failed' });
  }
}
