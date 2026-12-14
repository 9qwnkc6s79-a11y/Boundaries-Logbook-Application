/**
 * Camera proxy: auth, role gate, upstream URL, snapshot pacing, MJPEG frames.
 * Run: npx tsx scripts/verify-camera-feed.ts
 */
import { readFileSync } from 'node:fs';
import { hashPassword } from '../utils/passwordUtils.ts';
import {
  allowedCameraById,
  cameraTileById,
  cameraTilesForStore,
  cameraTilesFromListBody,
  camerasToShow,
  roleCanViewCamera,
} from '../utils/cameraTiles.ts';
import {
  CAMERA_LIST_CACHE_MS,
  cameraSessionNeedsRefresh,
  FUNCTION_MAX_DURATION_SEC,
  LIVE_WINDOW_MS,
  MAX_SNAPSHOT_BYTES,
  nextSnapshotDelay,
  SESSION_REFRESH_GRACE_MS,
  SESSION_REFRESH_WITHIN_MS,
  SESSION_TTL_MS,
  SNAPSHOT_INTERVAL_MS,
  SNAPSHOT_TIMEOUT_MS,
  STREAM_BUDGET_MS,
} from '../utils/cameraTiming.ts';
import { pushMjpegChunk, takeJpegs } from '../utils/mjpegFrames.ts';
import {
  bindCameraSessionUser,
  cameraAuthorizationCandidates,
  clearCameraSession,
  ensureCameraSession,
  readCameraSession,
  writeCameraSession,
} from '../services/cameraClient.ts';
import {
  bearerKind,
  cameraApiBase,
  camerasFromUpstream,
  loginCameraUser,
  resolvePrincipal,
  signCameraSession,
  upstreamAuthHeaders,
  upstreamCameraUrl,
  upstreamCamerasUrl,
  verifyCameraSession,
} from '../utils/cameraFeed.ts';
import {
  clearCameraListCache,
  handleCamera,
  identityFromLookup,
  usersFromArrayDocument,
  usersFromCollectionPage,
  verifyFirebaseWithLookup,
  type CameraDeps,
} from '../api/camera.ts';
import type { UserRecord } from '../utils/userRecords.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const SECRET = 'test-camera-session-secret';
const BASE = 'https://cameras.example.com';
const NOW = Date.parse('2026-12-08T18:00:00Z');

function jpegBytes(): Uint8Array {
  // SOI, a non-EOI marker, then EOI. Trailing bytes after EOI are not part of the frame.
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0xff, 0xd9]);
}

function deps(overrides: Partial<CameraDeps> = {}): CameraDeps & { calls: { url: string; init: RequestInit | undefined }[] } {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const baseFetch: CameraDeps['fetch'] = overrides.fetch || (async () => {
    return new Response(jpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } });
  });
  const { fetch: _ignored, ...rest } = overrides;
  return {
    calls,
    now: () => NOW,
    env: {
      baseUrl: BASE,
      token: '',
      headerName: '',
      sessionSecret: SECRET,
      orgId: 'org-boundaries',
    },
    loadDirectory: async () => [],
    verifyFirebase: async () => null,
    ...rest,
    fetch: async (input, init) => {
      calls.push({ url: String(input), init });
      return baseFetch(input, init);
    },
  };
}

async function managerToken(role = 'MANAGER') {
  return signCameraSession({ sub: 'u-mgr', email: 'gm@boundariescoffee.com', role }, SECRET, NOW);
}

const manager: UserRecord = {
  id: 'u-mgr',
  email: 'gm@boundariescoffee.com',
  role: 'MANAGER',
  active: true,
  storeId: 'store-elm',
  password: 'ignored',
};

async function main() {
  assert(roleCanViewCamera('MANAGER') && roleCanViewCamera('ADMIN'), 'managers and admins can view');
  assert(!roleCanViewCamera('TRAINER') && !roleCanViewCamera('TRAINEE') && !roleCanViewCamera(undefined), 'staff cannot view');

  assert(
    cameraTilesForStore('store-elm').map(c => c.id).join() === 'little-elm-entry,little-elm-handoff',
    'little elm fallback tiles',
  );
  assert(cameraTileById('little-elm-handoff')?.name === 'Little Elm Handoff Window', 'handoff label');
  assert(cameraTilesForStore('store-prosper').length === 0, 'prosper has no camera yet');
  assert(cameraTileById('../little-elm-entry') === null, 'path tricks are not ids');
  assert(cameraTileById('little-elm-entry')?.storeId === 'store-elm', 'known id');
  assert(cameraTileById('little-elm-patio') === null, 'static catalog does not invent cameras');
  assert(allowedCameraById('little-elm-entry')?.storeId === 'store-elm', 'entry is allowlisted');
  assert(allowedCameraById('little-elm-handoff')?.name === 'Little Elm Handoff Window', 'handoff is allowlisted');
  assert(allowedCameraById('little-elm-patio')?.storeId === 'store-elm', 'new little elm camera is allowlisted');
  assert(allowedCameraById('little-elm-patio')?.name === 'Little Elm Patio', 'unknown allowed id gets a label');
  assert(allowedCameraById('little-elm-') === null, 'bare prefix is not an id');
  assert(allowedCameraById('prosper-entry') === null, 'other prefixes are refused');
  assert(allowedCameraById('../little-elm-entry') === null, 'path tricks fail the allowlist');
  assert(allowedCameraById('little-elm-entry/../x') === null, 'slashes are not ids');

  assert(SNAPSHOT_INTERVAL_MS >= 2000 && SNAPSHOT_INTERVAL_MS <= 3000, 'snapshot pace is 2–3s');
  assert(nextSnapshotDelay(1000) === SNAPSHOT_INTERVAL_MS - 1000, 'wait out the rest of the interval');
  assert(nextSnapshotDelay(9000) === 0, 'a slow snapshot does not stack');
  assert(SNAPSHOT_TIMEOUT_MS < STREAM_BUDGET_MS, 'a snapshot gives up before the live budget');
  assert(STREAM_BUDGET_MS < FUNCTION_MAX_DURATION_SEC * 1000, 'live proxy ends before the function limit');
  assert(LIVE_WINDOW_MS >= 2 * 60 * 1000 && LIVE_WINDOW_MS <= 5 * 60 * 1000, 'live window is a few minutes');
  assert(MAX_SNAPSHOT_BYTES >= 64_000, 'snapshots of about 64KB fit');
  assert(SESSION_TTL_MS >= 7 * 24 * 60 * 60 * 1000, 'camera session outlasts a store week without a password');
  assert(SESSION_REFRESH_WITHIN_MS < SESSION_TTL_MS, 'renewal starts before the session ends');
  assert(SESSION_REFRESH_GRACE_MS >= 7 * 24 * 60 * 60 * 1000, 'a lapsed session can be renewed for a week');
  assert(cameraSessionNeedsRefresh(NOW + SESSION_TTL_MS, NOW) === 'fresh', 'a new session is not renewed immediately');
  assert(cameraSessionNeedsRefresh(NOW + 8 * 60 * 60 * 1000, NOW) === 'refresh', 'an 8-hour session is renewed before it dies');
  assert(cameraSessionNeedsRefresh(NOW - 60_000, NOW) === 'refresh', 'a recently expired session can be renewed');
  assert(cameraSessionNeedsRefresh(NOW - SESSION_REFRESH_GRACE_MS, NOW) === 'expired', 'past the renewal window the password is required');

  assert(cameraApiBase('https://cameras.example.com/') === 'https://cameras.example.com', 'trailing slash is an origin');
  assert(cameraApiBase('http://cameras.example.com') === null, 'http origin rejected');
  assert(cameraApiBase('https://user:secret@cameras.example.com') === null, 'credentials in the base rejected');
  assert(cameraApiBase('https://cameras.example.com/api/camera/snapshot/little-elm-entry') === null, 'path in the base rejected');
  assert(
    upstreamCameraUrl(BASE, 'little-elm-entry', 'snapshot') === `${BASE}/api/camera/snapshot/little-elm-entry`,
    'snapshot url',
  );
  assert(
    upstreamCameraUrl(BASE, 'little-elm-entry', 'stream') === `${BASE}/api/camera/stream/little-elm-entry`,
    'stream url',
  );
  assert(
    upstreamCameraUrl(BASE, 'little-elm-handoff', 'snapshot') === `${BASE}/api/camera/snapshot/little-elm-handoff`,
    'handoff snapshot url',
  );
  assert(
    upstreamCameraUrl(BASE, 'little-elm-patio', 'stream') === `${BASE}/api/camera/stream/little-elm-patio`,
    'prefix allowlist builds a stream url',
  );
  assert(upstreamCameraUrl(BASE, 'not-a-camera', 'snapshot') === null, 'unknown id has no upstream');
  assert(upstreamCameraUrl(BASE, 'prosper-entry', 'snapshot') === null, 'other store prefix has no upstream');
  assert(upstreamCameraUrl(undefined, 'little-elm-entry', 'snapshot') === null, 'missing base is not configured');
  assert(upstreamCamerasUrl(BASE) === `${BASE}/api/cameras`, 'catalog url');
  assert(upstreamCamerasUrl('http://cameras.example.com') === null, 'catalog rejects http');
  assert(CAMERA_LIST_CACHE_MS === 60_000, 'camera list cache is about a minute');

  assert(Object.keys(upstreamAuthHeaders({ token: '' })).length === 0, 'no token means no upstream auth header');
  assert(upstreamAuthHeaders({ token: '  ' }).Authorization === undefined, 'blank token is unset');
  assert(upstreamAuthHeaders({ token: 's3cret' }).Authorization === 'Bearer s3cret', 'default header is Bearer');
  assert(
    upstreamAuthHeaders({ token: 's3cret', headerName: 'Authorization' }).Authorization === 'Bearer s3cret',
    'explicit Authorization still uses Bearer',
  );
  assert(upstreamAuthHeaders({ token: 's3cret', headerName: 'X-Camera-Key' })['X-Camera-Key'] === 's3cret', 'custom header is the raw token');
  assert(upstreamAuthHeaders({ token: 'Bearer already' }).Authorization === 'Bearer already', 'do not double-prefix Bearer');
  assert(upstreamAuthHeaders({ token: 's3cret', headerName: 'Host' }).Host === undefined, 'cannot override host');

  const signed = await signCameraSession({ sub: 'u-mgr', email: 'GM@boundariescoffee.com', role: 'MANAGER' }, SECRET, NOW);
  const verified = await verifyCameraSession(signed.token, SECRET, NOW + 1000);
  assert(verified.ok && verified.claims.email === 'gm@boundariescoffee.com', 'session round-trip lowercases email');
  assert(verified.ok && verified.claims.exp === signed.expiresAt, 'session expiry matches');
  const tampered = await verifyCameraSession(`${signed.token.slice(0, -2)}aa`, SECRET, NOW);
  assert(!tampered.ok, 'tampered session is rejected');
  const expired = await verifyCameraSession(signed.token, SECRET, signed.expiresAt + 1);
  assert(!expired.ok, 'expired session is rejected');
  const wrongSecret = await verifyCameraSession(signed.token, 'other-secret', NOW);
  assert(!wrongSecret.ok, 'wrong secret is rejected');
  const unconfigured = await verifyCameraSession(signed.token, undefined, NOW);
  assert(unconfigured.ok === false && unconfigured.error === 'not-configured', 'missing secret cannot verify');
  assert(bearerKind(signed.token) === 'session', 'camera session is two segments');
  assert(bearerKind('aaa.bbb.ccc') === 'firebase', 'firebase token is three segments');

  const password = 'correct-horse';
  const hash = await hashPassword(password);
  const directory: UserRecord[] = [
    { ...manager, password: hash },
    { id: 'u-bar', email: 'bar@boundariescoffee.com', role: 'TRAINEE', active: true, password: hash },
    { id: 'u-off', email: 'off@boundariescoffee.com', role: 'MANAGER', active: false, password: hash },
  ];
  assert((await loginCameraUser('gm@boundariescoffee.com', password, directory)).ok, 'manager password works');
  assert((await loginCameraUser('gm@boundariescoffee.com', 'nope', directory)).ok === false, 'bad password fails');
  const trainee = await loginCameraUser('bar@boundariescoffee.com', password, directory);
  assert(trainee.ok === false && trainee.status === 403, 'trainee is forbidden');
  const inactive = await loginCameraUser('off@boundariescoffee.com', password, directory);
  assert(inactive.ok === false && inactive.status === 403, 'inactive manager is forbidden');
  const missing = await loginCameraUser('nobody@boundariescoffee.com', password, directory);
  assert(missing.ok === false && missing.status === 401, 'unknown email is unauthorized');

  assert(resolvePrincipal({ role: 'TRAINEE', email: 'bar@boundariescoffee.com' }, directory[1]).ok === false, 'directory trainee denied');
  const missingPerson = resolvePrincipal({ id: 'gone', email: 'gone@boundariescoffee.com', role: 'MANAGER' }, null);
  assert(missingPerson.ok === false, 'a manager claim for someone not in the directory is denied');
  const demoted = resolvePrincipal({ id: 'u-mgr', email: manager.email, role: 'MANAGER' }, { ...manager, role: 'TRAINEE' });
  assert(!demoted.ok, 'a signed manager claim loses access when the directory says trainee');
  const deactivated = resolvePrincipal({ id: 'u-mgr', email: manager.email, role: 'MANAGER' }, { ...manager, active: false });
  assert(!deactivated.ok, 'deactivated manager is forbidden');
  const lookupDown = resolvePrincipal({ id: 'u-mgr', email: manager.email, role: 'MANAGER' }, undefined);
  assert(lookupDown.ok, 'a signed manager still gets in when the directory read fails');
  const lookupDownTrainee = resolvePrincipal({ role: 'TRAINEE', email: 'bar@boundariescoffee.com' }, undefined);
  assert(!lookupDownTrainee.ok, 'a trainee claim does not get in when the directory read fails');

  const frame = jpegBytes();
  const wrapped = new Uint8Array([
    ...new TextEncoder().encode('--myboundary\r\nContent-Type: image/jpeg\r\n\r\n'),
    ...frame,
    ...new TextEncoder().encode('\r\n--myboundary\r\n'),
  ]);
  const scanned = takeJpegs(wrapped);
  assert(scanned.frames.length === 1 && scanned.frames[0].length === frame.length, 'jpeg pulled out of multipart');
  const splitAt = 4;
  const first = pushMjpegChunk(new Uint8Array(), wrapped.slice(0, splitAt));
  const second = pushMjpegChunk(first.rest, wrapped.slice(splitAt));
  assert(first.frames.length === 0 && second.frames.length === 1, 'a frame split across chunks is kept');

  const arrayDoc = {
    fields: {
      data: {
        arrayValue: {
          values: [{
            mapValue: {
              fields: {
                id: { stringValue: 'u-mgr' },
                email: { stringValue: 'gm@boundariescoffee.com' },
                role: { stringValue: 'TRAINEE' },
                password: { stringValue: hash },
                active: { booleanValue: true },
              },
            },
          }],
        },
      },
    },
  };
  const fromArray = usersFromArrayDocument(arrayDoc);
  assert(fromArray[0]?.password === hash, 'array doc password is readable');
  const page = usersFromCollectionPage({
    documents: [{
      name: 'projects/p/databases/(default)/documents/organizations/org-boundaries/users/u-mgr',
      fields: {
        email: { stringValue: 'gm@boundariescoffee.com' },
        role: { stringValue: 'MANAGER' },
      },
    }],
  });
  assert(page.users[0]?.id === 'u-mgr' && page.users[0]?.role === 'MANAGER', 'user doc id and role');

  const lookedUp = identityFromLookup({
    users: [{
      localId: 'u-mgr',
      email: 'gm@boundariescoffee.com',
      customAttributes: JSON.stringify({ role: 'ADMIN', storeId: 'store-elm' }),
    }],
  });
  assert(lookedUp?.role === 'ADMIN' && lookedUp.uid === 'u-mgr', 'firebase lookup claims');
  assert(identityFromLookup({ error: { message: 'INVALID_ID_TOKEN' } }) === null, 'bad firebase lookup');

  let lookupCalls = 0;
  const lookup = await verifyFirebaseWithLookup('header.payload.sig', 'web-key', async (input, init) => {
    lookupCalls += 1;
    assert(String(input).includes('accounts:lookup'), 'lookup hits identity toolkit');
    assert(String(input).includes('key=web-key'), 'lookup uses the web api key');
    const sent = JSON.parse(String(init?.body));
    assert(sent.idToken === 'header.payload.sig', 'lookup sends the bearer token');
    return new Response(JSON.stringify({
      users: [{ localId: 'u-mgr', email: 'gm@boundariescoffee.com', customAttributes: '{"role":"MANAGER"}' }],
    }), { status: 200 });
  });
  assert(lookupCalls === 1 && lookup?.role === 'MANAGER', 'firebase lookup verifies a token');

  const noAuth = await handleCamera({ method: 'GET', query: { id: 'little-elm-entry', mode: 'snapshot' } }, deps());
  assert(noAuth.kind === 'json' && noAuth.status === 401, 'missing bearer is 401');

  const token = (await managerToken()).token;
  let upstreamCalls = 0;
  const authed = deps({
    loadDirectory: async () => directory,
    fetch: async (input, init) => {
      upstreamCalls += 1;
      assert(String(input) === `${BASE}/api/camera/snapshot/little-elm-entry`, 'proxy calls the snapshot path');
      assert(init?.redirect === 'manual', 'redirects are not followed');
      const headers = init?.headers as Record<string, string>;
      assert(!headers.Authorization, 'empty upstream token sends no Authorization');
      return new Response(jpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    },
  });
  const shot = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry' },
    authorization: `Bearer ${token}`,
  }, authed);
  assert(shot.kind === 'jpeg' && shot.status === 200, 'manager snapshot is a jpeg');
  assert(upstreamCalls === 1, 'one upstream snapshot');
  if (shot.kind === 'jpeg') {
    assert(shot.body[0] === 0xff && shot.body[1] === 0xd8, 'jpeg magic preserved');
  }

  const withToken = deps({
    env: { baseUrl: BASE, token: 'upstream-secret', headerName: 'X-Camera-Key', sessionSecret: SECRET },
    loadDirectory: async () => directory,
    fetch: async (_input, init) => {
      const headers = init?.headers as Record<string, string>;
      assert(headers['X-Camera-Key'] === 'upstream-secret', 'configured header is sent upstream');
      assert(!headers.Authorization, 'custom header does not also set Authorization');
      return new Response(jpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    },
  });
  const keyed = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, withToken);
  assert(keyed.kind === 'jpeg', 'custom upstream header still returns the jpeg');

  const blocked = deps({ loadDirectory: async () => directory });
  const traineeSession = await signCameraSession({ sub: 'u-bar', email: 'bar@boundariescoffee.com', role: 'MANAGER' }, SECRET, NOW);
  const denied = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${traineeSession.token}`,
  }, blocked);
  assert(denied.kind === 'json' && denied.status === 403, 'directory role wins over a manager claim');
  assert(blocked.calls.length === 0, 'forbidden requests do not touch the camera');

  const missingId = await handleCamera({
    method: 'GET',
    query: { id: 'not-real', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, deps({ loadDirectory: async () => directory }));
  assert(missingId.kind === 'json' && missingId.status === 404, 'unknown camera is 404');

  const frames = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'frames' },
    authorization: `Bearer ${token}`,
  }, deps({ loadDirectory: async () => directory }));
  assert(frames.kind === 'json' && frames.status === 400, 'frames endpoint is not used');

  const offline = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, deps({
    loadDirectory: async () => directory,
    fetch: async () => new Response('nope', { status: 500, headers: { 'content-type': 'text/plain' } }),
  }));
  assert(offline.kind === 'json' && offline.status === 502 && offline.body.error === 'camera offline', 'upstream failure is camera offline');
  assert(!JSON.stringify(offline.kind === 'json' ? offline.body : {}).includes('cameras.example.com'), 'errors do not leak the upstream url');

  const unconfiguredBase = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, deps({
    env: { baseUrl: '', sessionSecret: SECRET },
    loadDirectory: async () => directory,
  }));
  assert(unconfiguredBase.kind === 'json' && unconfiguredBase.status === 503, 'missing base url is 503');

  const stream = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'stream' },
    authorization: `Bearer ${token}`,
  }, deps({
    env: { baseUrl: BASE, token: 'upstream-secret', sessionSecret: SECRET },
    loadDirectory: async () => directory,
    fetch: async (input, init) => {
      assert(String(input) === `${BASE}/api/camera/stream/little-elm-entry`, 'live uses the stream path');
      const headers = init?.headers as Record<string, string>;
      assert(headers.Authorization === 'Bearer upstream-secret', 'stream sends the bearer token');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(wrapped);
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'multipart/x-mixed-replace; boundary=myboundary' } });
    },
  }));
  assert(stream.kind === 'stream' && stream.status === 200, 'manager can open the live proxy');
  if (stream.kind === 'stream') {
    assert(stream.headers['X-Camera-Stream-Budget-Ms'] === String(STREAM_BUDGET_MS), 'stream tells the client the budget');
    assert(stream.contentType.includes('multipart/x-mixed-replace'), 'stream keeps the mjpeg content type');
  }

  const minted = await handleCamera({
    method: 'POST',
    query: {},
    body: { email: 'gm@boundariescoffee.com', password },
  }, deps({ loadDirectory: async () => directory }));
  assert(minted.kind === 'json' && minted.status === 200 && typeof minted.body.token === 'string', 'password mint returns a token');
  const mintedToken = minted.kind === 'json' ? String(minted.body.token) : '';
  const reused = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${mintedToken}`,
  }, deps({ loadDirectory: async () => directory }));
  assert(reused.kind === 'jpeg', 'a minted session can fetch a snapshot');

  const noSecret = await handleCamera({
    method: 'POST',
    query: {},
    body: { email: 'gm@boundariescoffee.com', password },
  }, deps({ env: { sessionSecret: '' }, loadDirectory: async () => directory }));
  assert(noSecret.kind === 'json' && noSecret.status === 503, 'session mint requires the secret');

  const lapsed = await signCameraSession(
    { sub: 'u-mgr', email: 'gm@boundariescoffee.com', role: 'MANAGER' },
    SECRET,
    NOW - SESSION_TTL_MS - 60_000,
  );
  const lapsedGet = deps({ loadDirectory: async () => directory });
  const lapsedImage = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${lapsed.token}`,
  }, lapsedGet);
  assert(lapsedImage.kind === 'json' && lapsedImage.status === 401, 'an expired session cannot fetch an image');
  assert(lapsedGet.calls.length === 0, 'an expired session does not reach the camera');
  const lapsedCheck = await verifyCameraSession(lapsed.token, SECRET, NOW, { graceMs: SESSION_REFRESH_GRACE_MS });
  assert(lapsedCheck.ok, 'the renewal window still accepts that session');
  const imageCheck = await verifyCameraSession(lapsed.token, SECRET, NOW);
  assert(!imageCheck.ok, 'image checks do not use the renewal window');

  const renewed = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${lapsed.token}`,
    body: { refresh: true, email: 'bar@boundariescoffee.com' },
  }, deps({ loadDirectory: async () => directory }));
  assert(renewed.kind === 'json' && renewed.status === 200, 'a lapsed manager session renews without the password');
  if (renewed.kind === 'json') {
    assert(renewed.body.email === 'gm@boundariescoffee.com', 'renewal keeps the signed person, not the body email');
    assert(renewed.body.expiresAt === NOW + SESSION_TTL_MS, 'renewal grants a full lifetime');
    assert(!JSON.stringify(renewed.body).includes(password), 'renewal response has no password');
  }
  const renewedToken = renewed.kind === 'json' ? String(renewed.body.token) : '';
  const afterRenew = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: `Bearer ${renewedToken}`,
  }, deps({ loadDirectory: async () => directory }));
  assert(afterRenew.kind === 'jpeg', 'a renewed session can fetch a snapshot');

  const dead = await signCameraSession(
    { sub: 'u-mgr', email: 'gm@boundariescoffee.com', role: 'MANAGER' },
    SECRET,
    NOW - SESSION_TTL_MS - SESSION_REFRESH_GRACE_MS - 60_000,
  );
  const tooOld = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${dead.token}`,
    body: { refresh: true },
  }, deps({ loadDirectory: async () => directory }));
  assert(tooOld.kind === 'json' && tooOld.status === 401, 'a session past the renewal window needs the password');

  const noBearerRenew = await handleCamera({
    method: 'POST',
    query: {},
    body: { refresh: true },
  }, deps({ loadDirectory: async () => directory }));
  assert(noBearerRenew.kind === 'json' && noBearerRenew.status === 401, 'renewal without a session is unauthorized');

  const demotedRenew = deps({
    loadDirectory: async () => [{ ...manager, role: 'TRAINEE', password: hash }],
  });
  const demotedSession = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${lapsed.token}`,
    body: { refresh: true },
  }, demotedRenew);
  assert(demotedSession.kind === 'json' && demotedSession.status === 403, 'a demoted manager cannot renew');
  assert(demotedRenew.calls.length === 0, 'a refused renewal does not touch the camera');

  const inactiveRenew = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${lapsed.token}`,
    body: { refresh: true },
  }, deps({
    loadDirectory: async () => [{ ...manager, active: false, password: hash }],
  }));
  assert(inactiveRenew.kind === 'json' && inactiveRenew.status === 403, 'a deactivated manager cannot renew');

  let firebaseRenewChecked = false;
  const firebaseRenew = await handleCamera({
    method: 'POST',
    query: {},
    authorization: 'Bearer header.payload.signature',
    body: { refresh: true },
  }, deps({
    loadDirectory: async () => directory,
    verifyFirebase: async () => {
      firebaseRenewChecked = true;
      return { uid: 'u-mgr', email: 'gm@boundariescoffee.com', role: 'MANAGER' };
    },
  }));
  assert(firebaseRenew.kind === 'json' && firebaseRenew.status === 401, 'a firebase token is not renewed as a camera session');
  assert(!firebaseRenewChecked, 'renewal does not treat a firebase token as a camera session');

  const directoryDown = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${lapsed.token}`,
    body: { refresh: true },
  }, deps({
    loadDirectory: async () => { throw new Error('firestore down'); },
  }));
  assert(directoryDown.kind === 'json' && directoryDown.status === 200, 'a signed manager still renews when the directory is down');

  const traineeSigned = await signCameraSession(
    { sub: 'u-bar', email: 'bar@boundariescoffee.com', role: 'TRAINEE' },
    SECRET,
    NOW,
  );
  const traineeRenew = await handleCamera({
    method: 'POST',
    query: {},
    authorization: `Bearer ${traineeSigned.token}`,
    body: { refresh: true },
  }, deps({
    loadDirectory: async () => { throw new Error('firestore down'); },
  }));
  assert(traineeRenew.kind === 'json' && traineeRenew.status === 403, 'a trainee session does not renew when the directory is down');

  const firebaseOk = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: 'Bearer header.payload.signature',
  }, deps({
    loadDirectory: async () => directory,
    verifyFirebase: async () => ({ uid: 'u-mgr', email: 'gm@boundariescoffee.com', role: 'ADMIN' }),
  }));
  assert(firebaseOk.kind === 'jpeg', 'firebase id token is accepted');

  const firebaseBad = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-entry', mode: 'snapshot' },
    authorization: 'Bearer header.payload.signature',
  }, deps({
    loadDirectory: async () => directory,
    verifyFirebase: async () => null,
  }));
  assert(firebaseBad.kind === 'json' && firebaseBad.status === 401, 'rejected firebase token is 401');

  const catalog = camerasFromUpstream({
    cameras: [
      { id: 'little-elm-entry', name: 'Entry Lane', status: 'offline' },
      { id: 'little-elm-handoff', name: 'https://cameras.example.com/secret', status: 'online' },
      { id: 'not-a-camera', name: 'Nope', status: 'online' },
      { cameraId: 'little-elm-patio', label: 'Patio', status: { state: 'weird' } },
      { id: 'little-elm-entry', name: 'Duplicate', status: 'online' },
    ],
  });
  assert(catalog.ok, 'wrapped cameras array is a list');
  if (catalog.ok) {
    assert(catalog.cameras.map(c => c.id).join() === 'little-elm-entry,little-elm-handoff,little-elm-patio', 'bad ids dropped, order kept');
    assert(catalog.cameras[0]?.name === 'Entry Lane', 'service name is used when it is safe');
    assert(catalog.cameras[1]?.name === 'Little Elm Handoff Window', 'url names fall back to the static label');
    assert(catalog.cameras[2]?.name === 'Patio', 'label is a name');
    assert(!JSON.stringify(catalog.cameras).includes('cameras.example.com'), 'catalog does not keep an upstream url');
    assert(!JSON.stringify(catalog.cameras).includes('offline'), 'status is not a gate and is not forwarded');
  }
  const bare = camerasFromUpstream(['little-elm-handoff', 'nope']);
  assert(bare.ok && bare.cameras.map(c => c.id).join() === 'little-elm-handoff', 'bare id array');
  const nested = camerasFromUpstream({ data: { cameras: [{ slug: 'little-elm-entry', title: 'Front Door' }] } });
  assert(nested.ok && nested.cameras[0]?.name === 'Front Door', 'nested data.cameras uses slug and title');
  const mapped = camerasFromUpstream({
    'little-elm-entry': { name: 'Drive Thru', status: 'offline' },
    'little-elm-handoff': { name: 'Handoff', status: 'online' },
    'other-cam': { name: 'Other' },
  });
  assert(mapped.ok && mapped.cameras.map(c => c.id).join() === 'little-elm-entry,little-elm-handoff', 'id map keeps allowlisted cameras');
  const dataList = camerasFromUpstream({ data: [{ id: 'little-elm-handoff', name: 'Window' }] });
  assert(dataList.ok && dataList.cameras[0]?.name === 'Window', 'data array is a list');
  assert(camerasFromUpstream({ ok: true }).ok === false, 'unrecognized body is not an empty catalog');
  assert(camerasFromUpstream({ cameras: [{ name: 'nameless', status: 'online' }] }).ok === false, 'entries without ids are not a catalog');
  assert(camerasFromUpstream({ cameras: [] }).ok === true, 'an empty catalog is still a catalog');

  const shownFallback = camerasToShow('store-elm', null).map(c => c.id).join();
  assert(shownFallback === 'little-elm-entry,little-elm-handoff', 'failed list falls back to static tiles');
  assert(camerasToShow('store-elm', []).length === 0, 'a successful empty list does not invent tiles');
  assert(
    camerasToShow('store-prosper', [{ id: 'little-elm-entry', storeId: 'store-prosper', name: 'Spoofed' }]).length === 0,
    'store id on the tile cannot move a camera',
  );
  const fromProxy = cameraTilesFromListBody({
    cameras: [
      { id: 'little-elm-patio', name: 'Side Patio', storeId: 'store-prosper' },
      { id: 'not-real', name: 'Nope' },
    ],
  });
  assert(fromProxy?.map(c => `${c.id}:${c.storeId}`).join() === 'little-elm-patio:store-elm', 'proxy list rechecks the allowlist');
  assert(cameraTilesFromListBody({ error: 'camera offline' }) === null, 'an error body is not a list');

  clearCameraListCache();
  let listNow = NOW;
  let listCalls = 0;
  const listFetch: CameraDeps['fetch'] = async (input, init) => {
    listCalls += 1;
    assert(String(input) === `${BASE}/api/cameras`, 'list calls the catalog path');
    assert(init?.redirect === 'manual', 'catalog redirects are not followed');
    const headers = init?.headers as Record<string, string>;
    assert(headers.Authorization === 'Bearer upstream-secret', 'catalog sends the bearer token');
    assert(headers.Accept === 'application/json', 'catalog asks for json');
    return new Response(JSON.stringify({
      cameras: [
        { id: 'little-elm-entry', name: 'Entry Lane', status: 'offline' },
        { id: 'little-elm-handoff', name: 'Handoff Window', status: 'online' },
        { id: '../little-elm-entry', name: 'Trick' },
        { id: 'prosper-entry', name: 'Prosper' },
      ],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const listDeps = () => deps({
    now: () => listNow,
    env: { baseUrl: BASE, token: 'upstream-secret', sessionSecret: SECRET },
    loadDirectory: async () => directory,
    fetch: listFetch,
  });
  const listed = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, listDeps());
  assert(listed.kind === 'json' && listed.status === 200, 'manager can list cameras');
  if (listed.kind === 'json') {
    const cameras = listed.body.cameras as { id: string; name: string; storeId: string }[];
    assert(cameras.map(c => c.id).join() === 'little-elm-entry,little-elm-handoff', 'list is the allowlisted pair');
    assert(cameras[0]?.name === 'Entry Lane' && cameras[0]?.storeId === 'store-elm', 'list keeps the service name and store');
    assert(cameras.every(c => c.storeId === 'store-elm'), 'every listed camera belongs to its prefix store');
    assert(!JSON.stringify(listed.body).includes(BASE), 'list response does not leak the upstream host');
  }
  const catalogFetches = () => listCalls;
  assert(catalogFetches() === 1, 'one catalog fetch');
  const listedAgain = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, listDeps());
  assert(listedAgain.kind === 'json' && listedAgain.status === 200, 'cached list still answers');
  assert(catalogFetches() === 1, 'a second list within a minute does not call upstream');
  listNow = NOW + CAMERA_LIST_CACHE_MS;
  const listedLater = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, listDeps());
  assert(listedLater.kind === 'json' && listedLater.status === 200, 'list refreshes after the cache window');
  assert(catalogFetches() === 2, 'the catalog is fetched again after a minute');

  const listDenied = deps({ loadDirectory: async () => directory, fetch: listFetch });
  const traineeList = await signCameraSession({ sub: 'u-bar', email: 'bar@boundariescoffee.com', role: 'MANAGER' }, SECRET, NOW);
  const forbiddenList = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${traineeList.token}`,
  }, listDenied);
  assert(forbiddenList.kind === 'json' && forbiddenList.status === 403, 'list uses the same role gate');
  assert(listDenied.calls.length === 0, 'forbidden list does not call upstream');
  const anonymousList = await handleCamera({ method: 'GET', query: { mode: 'list' } }, deps());
  assert(anonymousList.kind === 'json' && anonymousList.status === 401, 'list requires a bearer');

  clearCameraListCache();
  let brokenCalls = 0;
  const brokenList = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, deps({
    loadDirectory: async () => directory,
    fetch: async () => {
      brokenCalls += 1;
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  }));
  assert(brokenList.kind === 'json' && brokenList.status === 502, 'unrecognized catalog is an error so the tile can fall back');
  const brokenAgain = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, deps({
    loadDirectory: async () => directory,
    fetch: async () => {
      brokenCalls += 1;
      return new Response('nope', { status: 500, headers: { 'content-type': 'text/plain' } });
    },
  }));
  assert(brokenAgain.kind === 'json' && brokenAgain.status === 502 && brokenCalls === 2, 'a failed catalog is not cached');

  const listUnconfigured = await handleCamera({
    method: 'GET',
    query: { mode: 'list' },
    authorization: `Bearer ${token}`,
  }, deps({
    env: { baseUrl: '', sessionSecret: SECRET },
    loadDirectory: async () => directory,
  }));
  assert(listUnconfigured.kind === 'json' && listUnconfigured.status === 503, 'list without a base url is 503');

  const patio = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-patio', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, deps({
    loadDirectory: async () => directory,
    fetch: async input => {
      assert(String(input) === `${BASE}/api/camera/snapshot/little-elm-patio`, 'allowlisted id is forwarded');
      return new Response(jpegBytes(), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    },
  }));
  assert(patio.kind === 'jpeg', 'a new little elm camera can be snapshotted');

  const otherStore = deps({ loadDirectory: async () => directory });
  const refused = await handleCamera({
    method: 'GET',
    query: { id: 'prosper-entry', mode: 'snapshot' },
    authorization: `Bearer ${token}`,
  }, otherStore);
  assert(refused.kind === 'json' && refused.status === 404, 'an id outside the prefix allowlist is 404');
  assert(otherStore.calls.length === 0, 'refused ids are not forwarded');

  const busy = await handleCamera({
    method: 'GET',
    query: { id: 'little-elm-handoff', mode: 'stream' },
    authorization: `Bearer ${token}`,
  }, deps({
    loadDirectory: async () => directory,
    fetch: async input => {
      assert(String(input) === `${BASE}/api/camera/stream/little-elm-handoff`, 'handoff live uses the stream path');
      return new Response('busy', { status: 503, headers: { 'content-type': 'text/plain' } });
    },
  }));
  assert(busy.kind === 'json' && busy.status === 503 && busy.body.error === 'camera busy', 'stream 503 stays 503 so the tile can fall back');
  assert(!JSON.stringify(busy.kind === 'json' ? busy.body : {}).includes(BASE), 'busy response does not leak the upstream url');

  clearCameraListCache();

  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => { memory.set(key, String(value)); },
      removeItem: (key: string) => { memory.delete(key); },
      clear: () => { memory.clear(); },
      key: (index: number) => Array.from(memory.keys())[index] ?? null,
      get length() { return memory.size; },
    },
  });
  const wall = Date.now();
  assert(cameraAuthorizationCandidates(null, null).length === 0, 'no login means no camera header');
  assert(
    cameraAuthorizationCandidates('firebase-token', 'camera-token').join() === 'Bearer firebase-token,Bearer camera-token',
    'a camera session is the fallback when firebase is rejected',
  );
  assert(cameraAuthorizationCandidates(null, 'camera-token').join() === 'Bearer camera-token', 'legacy login uses the camera session');

  writeCameraSession({ token: 'kept.session', expiresAt: wall - 60_000, email: 'GM@boundariescoffee.com' });
  assert(readCameraSession(wall) === null, 'an expired session is not sent on an image request');
  assert(memory.get('boundaries_camera_session'), 'an expired session stays on this computer so it can be renewed');
  writeCameraSession({ token: 'old.session', expiresAt: wall - SESSION_REFRESH_GRACE_MS - 1000, email: 'gm@boundariescoffee.com' });
  assert(readCameraSession(wall) === null && !memory.has('boundaries_camera_session'), 'a session past the renewal window is removed');

  const realFetch = globalThis.fetch;
  try {
    bindCameraSessionUser('gm@boundariescoffee.com');
    writeCameraSession({ token: 'other.session', expiresAt: wall + SESSION_TTL_MS, email: 'other@boundariescoffee.com' });
    let mismatchCalls = 0;
    globalThis.fetch = async () => {
      mismatchCalls += 1;
      return new Response('no', { status: 500 });
    };
    const mismatch = await ensureCameraSession();
    assert(mismatch === false && mismatchCalls === 0, 'someone else\'s camera session is not renewed');
    assert(!memory.has('boundaries_camera_session'), 'a mismatched camera session is cleared');

    writeCameraSession({ token: 'lapsed.session', expiresAt: wall - 60_000, email: 'gm@boundariescoffee.com' });
    let renewCalls = 0;
    globalThis.fetch = async (_input, init) => {
      renewCalls += 1;
      const headers = new Headers(init?.headers);
      assert(headers.get('authorization') === 'Bearer lapsed.session', 'renewal sends the saved session');
      const sent = JSON.parse(String(init?.body));
      assert(sent.refresh === true && sent.password === undefined, 'renewal does not send a password');
      return new Response(JSON.stringify({
        token: 'renewed.session',
        expiresAt: wall + SESSION_TTL_MS,
        email: 'gm@boundariescoffee.com',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const renewedLocal = await ensureCameraSession();
    assert(renewedLocal === true && renewCalls === 1, 'a saved lapsed session renews once');
    const usable = readCameraSession(wall);
    assert(usable?.token === 'renewed.session', 'image requests use the renewed session');

    renewCalls = 0;
    const again = await ensureCameraSession();
    assert(again === true && renewCalls === 0, 'a fresh session does not call the server');
  } finally {
    globalThis.fetch = realFetch;
    bindCameraSessionUser(null);
    clearCameraSession();
  }

  const clientFiles = [
    'components/CameraFeed.tsx',
    'components/CameraTilePreview.tsx',
    'services/cameraClient.ts',
    'utils/cameraTiles.ts',
    'utils/cameraTiming.ts',
    'utils/mjpegFrames.ts',
    'App.tsx',
    'index.tsx',
    'components/ManagerHub.tsx',
  ];
  for (const file of clientFiles) {
    const text = readFileSync(file, 'utf8');
    assert(!text.includes('cameras.boundariescoffee.com'), `${file} must not hardcode the camera host`);
    assert(!text.includes('CAMERA_API_TOKEN'), `${file} must not mention the upstream token`);
    assert(!text.includes('CAMERA_API_BASE_URL'), `${file} must not mention the upstream base url`);
  }
  const server = readFileSync('api/camera.ts', 'utf8');
  assert(!server.includes('/api/camera/frames'), 'server does not call the frames route');
  assert(!server.includes("status === 'offline'") && !server.includes('status == "offline"'), 'upstream status is not a gate');
  assert(server.includes('/api/cameras'), 'list reads the upstream catalog');
  assert(server.includes('camera busy'), 'stream viewer cap is a distinct response');
  const feed = readFileSync('components/CameraFeed.tsx', 'utf8');
  assert(feed.includes('fetchCameraList'), 'the tile loads cameras from the proxy');
  assert(feed.includes('camerasToShow'), 'a failed list falls back in the tile');
  assert(feed.includes('camera busy'), 'a busy stream falls back to snapshots');
  const client = readFileSync('services/cameraClient.ts', 'utf8');
  assert(client.includes('refresh: true'), 'the browser renews a camera session without a password');
  assert(client.includes('ensureCameraSession'), 'image requests renew the session first');
  const app = readFileSync('App.tsx', 'utf8');
  assert(app.includes('ensureCameraSession'), 'a restored manager login renews the camera session');
  assert(app.includes('bindCameraSessionUser'), 'the open login is the person the camera session belongs to');

  console.log('camera feed checks passed');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
