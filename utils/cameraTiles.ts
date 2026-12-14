/**
 * Store camera tiles.
 *
 * CAMERA_TILES is the fallback catalog when GET /api/camera?mode=list fails.
 * The server proxies any id that matches the id regex and a prefix in
 * CAMERA_STORE_PREFIXES, so a new camera on the service can show up without
 * a code change. An id outside that allowlist is never forwarded upstream.
 * This file is imported by the browser. It has ids and labels only.
 */

export interface CameraTile {
  id: string;
  storeId: string;
  name: string;
}

export const CAMERA_TILES: CameraTile[] = [
  {
    id: 'little-elm-entry',
    storeId: 'store-elm',
    name: 'Little Elm Drive-Thru',
  },
  {
    id: 'little-elm-handoff',
    storeId: 'store-elm',
    name: 'Little Elm Handoff Window',
  },
];

/** Longest prefix wins. A matching id must continue past the prefix. */
export const CAMERA_STORE_PREFIXES: readonly { prefix: string; storeId: string }[] = [
  { prefix: 'little-elm-', storeId: 'store-elm' },
];

const CAMERA_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const CAMERA_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 '&.,-]{0,79}$/;

export function roleCanViewCamera(role: string | null | undefined): boolean {
  return role === 'MANAGER' || role === 'ADMIN';
}

export function cameraTilesForStore(storeId: string): CameraTile[] {
  return CAMERA_TILES.filter(camera => camera.storeId === storeId);
}

/** Static fallback catalog only. Use allowedCameraById for the proxy gate. */
export function cameraTileById(id: string | null | undefined): CameraTile | null {
  const clean = (id || '').trim();
  if (!CAMERA_ID_RE.test(clean)) return null;
  return CAMERA_TILES.find(camera => camera.id === clean) || null;
}

export function cleanCameraName(raw: string | null | undefined): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (!CAMERA_NAME_RE.test(clean)) return '';
  if (/https?:|\/\//i.test(clean)) return '';
  return clean;
}

function nameFromCameraId(id: string): string {
  const known = CAMERA_TILES.find(camera => camera.id === id);
  if (known) return known.name;
  return id
    .split('-')
    .filter(Boolean)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * Prefix allowlist plus the id regex. This is the only id the proxy may forward.
 * Known tiles keep their static name. Any other allowed id gets a readable label.
 */
export function allowedCameraById(id: string | null | undefined): CameraTile | null {
  const clean = (id || '').trim();
  if (!CAMERA_ID_RE.test(clean)) return null;
  const prefixes = [...CAMERA_STORE_PREFIXES].sort((a, b) => b.prefix.length - a.prefix.length);
  const match = prefixes.find(entry => clean.startsWith(entry.prefix) && clean.length > entry.prefix.length);
  if (!match) return null;
  return {
    id: clean,
    storeId: match.storeId,
    name: nameFromCameraId(clean),
  };
}

/**
 * Cameras to render for a store.
 * `listed === null` means the list request failed, so use the static catalog.
 * A successful list is filtered to this store. Ids outside the allowlist are dropped.
 */
export function camerasToShow(storeId: string, listed: CameraTile[] | null): CameraTile[] {
  if (listed === null) return cameraTilesForStore(storeId);
  const out: CameraTile[] = [];
  const seen = new Set<string>();
  for (const camera of listed) {
    const allowed = allowedCameraById(camera?.id);
    if (!allowed || allowed.storeId !== storeId || seen.has(allowed.id)) continue;
    seen.add(allowed.id);
    out.push({
      id: allowed.id,
      storeId: allowed.storeId,
      name: cleanCameraName(camera.name) || allowed.name,
    });
  }
  return out;
}

/** Proxy JSON (`{ cameras: [...] }`) or a bare array. Null when the body is not a list. */
export function cameraTilesFromListBody(body: unknown): CameraTile[] | null {
  const raw = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { cameras?: unknown }).cameras)
      ? (body as { cameras: unknown[] }).cameras
      : null;
  if (!raw) return null;
  const out: CameraTile[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as { id?: unknown; name?: unknown };
    if (typeof row.id !== 'string') continue;
    const allowed = allowedCameraById(row.id);
    if (!allowed || seen.has(allowed.id)) continue;
    seen.add(allowed.id);
    const name = typeof row.name === 'string' ? cleanCameraName(row.name) : '';
    out.push({ id: allowed.id, storeId: allowed.storeId, name: name || allowed.name });
  }
  return out;
}
