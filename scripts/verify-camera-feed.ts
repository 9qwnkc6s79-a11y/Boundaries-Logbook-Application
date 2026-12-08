/**
 * Camera proxy: auth, role gate, upstream URL, snapshot pacing, MJPEG frames.
 * Run: npx tsx scripts/verify-camera-feed.ts
 */
import { readFileSync } from 'node:fs';
import { hashPassword } from '../utils/passwordUtils.ts';
import { cameraTileById, cameraTilesForStore, roleCanViewCamera } from '../utils/cameraTiles.ts';
import {
  FUNCTION_MAX_DURATION_SEC,
  LIVE_WINDOW_MS,
  MAX_SNAPSHOT_BYTES,
  nextSnapshotDelay,
  SNAPSHOT_INTERVAL_MS,
  SNAPSHOT_TIMEOUT_MS,
  STREAM_BUDGET_MS,
} from '../utils/cameraTiming.ts';
import { pushMjpegChunk, takeJpegs } from '../utils/mjpegFrames.ts';
import {
  bearerKind,
  cameraApiBase,
  loginCameraUser,
  resolvePrincipal,
  signCameraSession,
  upstreamAuthHeaders,
  upstreamCameraUrl,
  verifyCameraSession,
} from '../utils/cameraFeed.ts';
import {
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

  assert(cameraTilesForStore('store-elm').map(c => c.id).join() === 'little-elm-entry', 'little elm tile');
  assert(cameraTilesForStore('store-prosper').length === 0, 'prosper has no camera yet');
  assert(cameraTileById('../little-elm-entry') === null, 'path tricks are not ids');
  assert(cameraTileById('little-elm-entry')?.storeId === 'store-elm', 'known id');

  assert(SNAPSHOT_INTERVAL_MS >= 2000 && SNAPSHOT_INTERVAL_MS <= 3000, 'snapshot pace is 2–3s');
  assert(nextSnapshotDelay(1000) === SNAPSHOT_INTERVAL_MS - 1000, 'wait out the rest of the interval');
  assert(nextSnapshotDelay(9000) === 0, 'a slow snapshot does not stack');
  assert(SNAPSHOT_TIMEOUT_MS < STREAM_BUDGET_MS, 'a snapshot gives up before the live budget');
  assert(STREAM_BUDGET_MS < FUNCTION_MAX_DURATION_SEC * 1000, 'live proxy ends before the function limit');
  assert(LIVE_WINDOW_MS >= 2 * 60 * 1000 && LIVE_WINDOW_MS <= 5 * 60 * 1000, 'live window is a few minutes');
  assert(MAX_SNAPSHOT_BYTES >= 64_000, 'snapshots of about 64KB fit');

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
  assert(upstreamCameraUrl(BASE, 'not-a-camera', 'snapshot') === null, 'unknown id has no upstream');
  assert(upstreamCameraUrl(undefined, 'little-elm-entry', 'snapshot') === null, 'missing base is not configured');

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

  console.log('camera feed checks passed');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
