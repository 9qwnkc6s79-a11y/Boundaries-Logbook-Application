/**
 * Shared camera timings. The live proxy has to end before the Vercel
 * function max duration (see api/camera.ts, maxDuration 60).
 */

/** Wait this long between snapshot *starts*, but never overlap one. */
export const SNAPSHOT_INTERVAL_MS = 2500;

/** Upstream snapshots are slow (~3–4s). Give up before the live budget. */
export const SNAPSHOT_TIMEOUT_MS = 12_000;

/** How long a single proxied MJPEG response may stay open. */
export const STREAM_BUDGET_MS = 50_000;

/** Must match `export const config = { maxDuration: 60 }` in api/camera.ts. */
export const FUNCTION_MAX_DURATION_SEC = 60;

/** Opt-in live view closes itself so the store uplink is not held open. */
export const LIVE_WINDOW_MS = 3 * 60 * 1000;

/** If the proxied stream produces no JPEG in this time, fall back to snapshots. */
export const LIVE_FIRST_FRAME_MS = 8_000;

/** Don't reconnect a live stream in a tight loop when the host closes it early. */
export const LIVE_RECONNECT_MIN_MS = 5_000;

/**
 * How long a password-checked camera session stays valid.
 * BrewShift itself remembers only an email and does not expire, and a store
 * PC stays on that login overnight and across days off. Opening the app
 * renews this while the person is still an active manager or admin.
 */
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

/** Renew once less than this remains, so an open dashboard does not fall off at the end. */
export const SESSION_REFRESH_WITHIN_MS = 24 * 60 * 60 * 1000;

/**
 * A signed session can be exchanged for a new one until this long after exp.
 * Image requests still require an unexpired token. This covers store PCs
 * whose earlier 8-hour sessions have lapsed but are still saved. After this,
 * the password is required again.
 */
export const SESSION_REFRESH_GRACE_MS = 14 * 24 * 60 * 60 * 1000;

export type CameraSessionFreshness = 'fresh' | 'refresh' | 'expired';

/** 'fresh' can be used as-is. 'refresh' needs a new token. 'expired' cannot be renewed. */
export function cameraSessionNeedsRefresh(expiresAt: number, now: number): CameraSessionFreshness {
  if (!Number.isFinite(expiresAt) || !Number.isFinite(now)) return 'expired';
  if (expiresAt - now > SESSION_REFRESH_WITHIN_MS) return 'fresh';
  if (expiresAt + SESSION_REFRESH_GRACE_MS > now) return 'refresh';
  return 'expired';
}

/** How long a warm function may trust a directory role before reading Firestore again. */
export const ROLE_CACHE_MS = 5 * 60 * 1000;

export const MAX_SNAPSHOT_BYTES = 2_000_000;
export const MAX_JPEG_BUFFER = 2_000_000;

/** How long a warm function may reuse GET /api/cameras. */
export const CAMERA_LIST_CACHE_MS = 60_000;

/** Give up on the camera catalog before a snapshot would. */
export const LIST_TIMEOUT_MS = 8_000;

/** Upstream catalog bodies larger than this are not a camera list. */
export const MAX_CAMERA_LIST_BYTES = 256_000;

export function nextSnapshotDelay(elapsedMs: number, intervalMs = SNAPSHOT_INTERVAL_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return intervalMs;
  return Math.max(0, intervalMs - elapsedMs);
}
