/**
 * Drive-thru matcher: van exclusion, 150s cap, window tie-break, Toast eligibility.
 * Run: npx tsx scripts/verify-drive-thru-match.ts
 */
import { median, matchDriveThru, matchNoteLabel, minCostAssignment, type CameraVisit, type LaneCheck } from '../utils/driveThruMatch.ts';
import { driveThruFixtureReport } from '../utils/driveThruFixture.ts';
import { driveThruFixturePreviewAllowed } from '../utils/driveThruStores.ts';
import { chicagoDayWindow, formatChicagoTime } from '../utils/driveThruTime.ts';
import { laneChecksFromOrders } from '../utils/driveThruToast.ts';
import { parseMatchNotes, visitsFromPayload } from '../utils/driveThruVisits.ts';
import { clearDriveThruCaches, handleDriveThru, type DriveThruDeps } from '../api/drive-thru-cars.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function visit(partial: Partial<CameraVisit> & Pick<CameraVisit, 'visitId' | 'firstContactAt'>): CameraVisit {
  return {
    enteredAt: null,
    greetKind: 'window',
    windowArriveAt: null,
    windowLeaveAt: null,
    exitAt: null,
    totalTripS: null,
    waitToGreetS: null,
    matchConfidence: null,
    vehicleNote: null,
    matchNotes: null,
    ...partial,
  };
}

function check(partial: Partial<LaneCheck> & Pick<LaneCheck, 'id' | 'createdAt'>): LaneCheck {
  return {
    checkNumber: partial.id,
    total: 5,
    itemCount: 1,
    items: '1x Drip Coffee',
    hasFood: false,
    ...partial,
  };
}

function reportFor(visits: CameraVisit[], checks: LaneCheck[]) {
  return matchDriveThru({
    storeId: 'store-elm',
    storeLabel: 'Little Elm',
    date: '2026-12-14',
    visits,
    checks,
  });
}

function car(report: ReturnType<typeof reportFor>, visitId: number) {
  return report.cars.find(row => row.visitId === visitId) || null;
}

function forbiddenKeys(value: unknown, path = 'report'): string[] {
  const blocked = new Set(['customer', 'tabName', 'firstName', 'lastName', 'email', 'phone', 'server', 'guest', 'guestName']);
  const found: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => found.push(...forbiddenKeys(item, `${path}[${index}]`)));
    return found;
  }
  if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) {
      if (blocked.has(key)) found.push(`${path}.${key}`);
      found.push(...forbiddenKeys(inner, `${path}.${key}`));
    }
  }
  return found;
}

function assignmentSum(cost: number[][], pairs: Array<[number, number]>): number {
  return pairs.reduce((sum, [row, col]) => sum + cost[row][col], 0);
}

function bruteSum(cost: number[][]): number {
  const rows = cost.length;
  const cols = cost[0].length;
  const used = new Array<boolean>(cols).fill(false);
  let best = Number.POSITIVE_INFINITY;
  const rec = (row: number, sum: number) => {
    if (sum >= best) return;
    if (row === rows) {
      best = sum;
      return;
    }
    for (let col = 0; col < cols; col++) {
      if (used[col]) continue;
      used[col] = true;
      rec(row + 1, sum + cost[row][col]);
      used[col] = false;
    }
  };
  rec(0, 0);
  return best;
}

function dec14Cluster() {
  // Times from the Dec 14 writeup. #54 was created while the van (v47) was
  // still at the window, and #56 was created while v48 was at the window.
  const van = visit({
    visitId: 47,
    firstContactAt: '2026-12-14T16:33:19.000Z',
    windowArriveAt: '2026-12-14T16:33:30.000Z',
    windowLeaveAt: '2026-12-14T16:36:15.000Z',
    vehicleNote: 'company_van: white',
    matchNotes: 'recording_review',
  });
  const v48 = visit({
    visitId: 48,
    firstContactAt: '2026-12-14T16:36:11.600Z',
    windowArriveAt: '2026-12-14T16:36:12.000Z',
    windowLeaveAt: '2026-12-14T16:42:33.000Z',
    matchNotes: 'exit_estimated_from_window_leave',
  });
  const v49 = visit({
    visitId: 49,
    firstContactAt: '2026-12-14T16:42:30.200Z',
    windowArriveAt: '2026-12-14T16:42:40.000Z',
    windowLeaveAt: '2026-12-14T16:43:10.000Z',
  });
  const check54 = check({ id: '54', checkNumber: '54', createdAt: '2026-12-14T16:35:45.000Z', total: 11.2, itemCount: 4, items: '4x Add Value' });
  const check56 = check({ id: '56', checkNumber: '56', createdAt: '2026-12-14T16:39:27.000Z', total: 9.62, itemCount: 5, items: '4x Add Value, 1x Drip Coffee' });
  return reportFor([van, v48, v49], [check54, check56]);
}

function windowTieBreak() {
  const atWindow = visit({
    visitId: 1,
    firstContactAt: '2026-12-14T16:00:00.000Z',
    windowArriveAt: '2026-12-14T15:59:50.000Z',
    windowLeaveAt: '2026-12-14T16:00:10.000Z',
  });
  const sameGap = visit({
    visitId: 2,
    firstContactAt: '2026-12-14T16:00:00.000Z',
    windowArriveAt: '2026-12-14T16:00:30.000Z',
    windowLeaveAt: '2026-12-14T16:00:40.000Z',
  });
  const created = check({ id: 'c', checkNumber: '10', createdAt: '2026-12-14T16:00:00.000Z' });
  return reportFor([sameGap, atWindow], [created]);
}

function gapCap() {
  const base = '2026-12-14T17:00:00.000Z';
  const within = reportFor(
    [visit({ visitId: 1, firstContactAt: base })],
    [check({ id: 'edge', createdAt: '2026-12-14T17:02:30.000Z' })],
  );
  const past = reportFor(
    [visit({ visitId: 1, firstContactAt: base })],
    [check({ id: 'past', createdAt: '2026-12-14T17:02:30.001Z' })],
  );
  const confident = reportFor(
    [visit({ visitId: 1, firstContactAt: base })],
    [check({ id: 'ok', createdAt: '2026-12-14T17:01:00.000Z' })],
  );
  const weak = reportFor(
    [visit({ visitId: 1, firstContactAt: base })],
    [check({ id: 'weak', createdAt: '2026-12-14T17:01:00.001Z' })],
  );
  return { within, past, confident, weak };
}

function vanWouldHaveWon() {
  const van = visit({
    visitId: 47,
    firstContactAt: '2026-12-14T16:00:00.000Z',
    windowArriveAt: '2026-12-14T16:00:00.000Z',
    windowLeaveAt: '2026-12-14T16:05:00.000Z',
    vehicleNote: 'company_van',
  });
  const customer = visit({
    visitId: 48,
    firstContactAt: '2026-12-14T16:00:40.000Z',
    windowArriveAt: '2026-12-14T16:00:45.000Z',
    windowLeaveAt: '2026-12-14T16:02:00.000Z',
  });
  const lane = check({ id: '54', checkNumber: '54', createdAt: '2026-12-14T16:00:10.000Z' });
  return reportFor([van, customer], [lane]);
}

function vanIsTheOnlyNearbyCar() {
  const van = visit({
    visitId: 47,
    firstContactAt: '2026-12-14T16:00:00.000Z',
    windowArriveAt: '2026-12-14T16:00:00.000Z',
    windowLeaveAt: '2026-12-14T16:02:00.000Z',
    vehicleNote: 'company_van',
  });
  const lane = check({ id: '54', checkNumber: '54', createdAt: '2026-12-14T16:00:10.000Z' });
  return reportFor([van], [lane]);
}

function crossedAssignment() {
  const v1 = visit({ visitId: 1, firstContactAt: '2026-12-14T18:00:00.000Z' });
  const v2 = visit({ visitId: 2, firstContactAt: '2026-12-14T18:01:40.000Z' });
  const a = check({ id: 'a', checkNumber: '1', createdAt: '2026-12-14T18:00:40.000Z' });
  const b = check({ id: 'b', checkNumber: '2', createdAt: '2026-12-14T18:00:50.000Z' });
  return reportFor([v1, v2], [a, b]);
}

const names = new Map([['lane-1', 'Lane 1'], ['lane-2', 'Lane 2'], ['dd', 'DoorDash - Delivery'], ['uber', 'Uber Eats'], ['tap', 'TapMango']]);

function order(partial: Record<string, unknown>) {
  return {
    source: 'In Store',
    openedDate: '2026-12-14T12:00:00.000Z',
    diningOption: { guid: 'lane-1' },
    checks: [],
    ...partial,
  };
}

function dec14Orders() {
  return [
    order({
      openedDate: '2026-12-14T16:36:11.600Z',
      customer: { firstName: 'SecretPerson', lastName: 'SecretLast', email: 'secret@example.com', phone: '555-0100' },
      checks: [{
        guid: 'check-54',
        displayNumber: 54,
        createdDate: '2026-12-14T16:35:45.000Z',
        totalAmount: 11.2,
        tabName: 'SecretTab',
        selections: [
          { displayName: 'Add Value', quantity: 4, selectionType: 'NONE' },
          { displayName: 'Oat Milk', quantity: 1, selectionType: 'MODIFIER' },
        ],
      }],
    }),
    order({
      checks: [{
        guid: 'check-56',
        displayNumber: '56',
        createdDate: '2026-12-14T16:39:27.000Z',
        totalAmount: 9.62,
        selections: [
          { displayName: 'Add Value', quantity: 4 },
          { displayName: 'Drip Coffee', quantity: 1 },
        ],
      }],
    }),
    order({
      diningOption: { guid: 'dd' },
      source: 'API',
      createdByClientName: 'DoorDash',
      checks: [{ guid: 'dd1', displayNumber: '63', createdDate: '2026-12-14T17:02:10.000Z', totalAmount: 18.95, selections: [{ displayName: 'Latte', quantity: 1 }] }],
    }),
    order({
      diningOption: { guid: 'uber' },
      checks: [{ guid: 'ub1', displayNumber: '80', createdDate: '2026-12-14T17:10:00.000Z', totalAmount: 12, selections: [{ displayName: 'Latte', quantity: 1 }] }],
    }),
    order({
      diningOption: { guid: 'tap' },
      checks: [{ guid: 'tap1', displayNumber: '81', createdDate: '2026-12-14T17:11:00.000Z', totalAmount: 6, selections: [{ displayName: 'Latte', quantity: 1 }] }],
    }),
    order({
      voided: true,
      checks: [{ guid: 'void-order', displayNumber: '1', createdDate: '2026-12-14T16:20:00.000Z', totalAmount: 4, selections: [{ displayName: 'Drip Coffee', quantity: 1 }] }],
    }),
    order({
      checks: [{ guid: 'void-check', displayNumber: '2', voided: true, createdDate: '2026-12-14T16:21:00.000Z', totalAmount: 4, selections: [{ displayName: 'Drip Coffee', quantity: 1 }] }],
    }),
    order({
      deleted: true,
      checks: [{ guid: 'deleted', displayNumber: '3', createdDate: '2026-12-14T16:22:00.000Z', totalAmount: 4, selections: [{ displayName: 'Drip Coffee', quantity: 1 }] }],
    }),
    order({
      checks: [{ guid: 'zero', displayNumber: '4', createdDate: '2026-12-14T16:23:00.000Z', totalAmount: 0, selections: [{ displayName: 'Drip Coffee', quantity: 1 }] }],
    }),
    order({
      diningOption: { guid: 'lane-2' },
      checks: [{ guid: 'lane2', displayNumber: '70', createdDate: '2026-12-14T18:00:00.000Z', totalAmount: 3.5, selections: [{ displayName: 'Kolache', quantity: 1 }] }],
    }),
    order({
      source: 'Online',
      checks: [{ guid: 'online', displayNumber: '90', createdDate: '2026-12-14T18:05:00.000Z', totalAmount: 7, selections: [{ displayName: 'Latte', quantity: 1 }] }],
    }),
  ];
}

function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cluster = dec14Cluster();
const matched54 = car(cluster, 48);
assert(matched54?.checkNumber === '54', `#54 stays with v48, got ${matched54?.checkNumber}`);
assert(matched54?.matchStatus === 'matched', `#54 gap is inside 60s, got ${matched54?.matchStatus} ${matched54?.gapS}`);
assert(matched54?.gapS === -26.6, `v48 gap ${matched54?.gapS}`);
assert(matched54?.matchNotes === 'exit_estimated_from_window_leave', 'v48 keeps match_notes');
assert(cluster.nonCustomer.length === 1 && cluster.nonCustomer[0].visitId === 47, 'van is listed separately');
assert(cluster.nonCustomer[0].checkNumber === null, 'van is not paired to a check');
assert(cluster.nonCustomer[0].matchNotes === 'recording_review', 'van match_notes show');
assert(cluster.unmatchedChecks.some(row => row.checkNumber === '56'), '#56 stays an unmatched check');
assert(!cluster.cars.some(row => row.checkNumber === '56'), '#56 is not forced onto a car past 150s');
assert(!cluster.nonCustomer.some(row => row.checkNumber === '56' || row.checkNumber === '54'), 'van takes neither nearby check');
assert(car(cluster, 49)?.matchStatus === 'unmatched_visit', 'v49 has no check inside 150s');

const stolen = vanWouldHaveWon();
assert(car(stolen, 48)?.checkNumber === '54', 'a closer van does not take the check from the customer car');
assert(stolen.nonCustomer[0].checkNumber === null, 'closer van still has no check');

const onlyVan = vanIsTheOnlyNearbyCar();
assert(onlyVan.nonCustomer[0].checkNumber === null, 'a van is never given the only nearby check');
assert(onlyVan.unmatchedChecks[0]?.checkNumber === '54', 'that check stays unmatched');
assert(onlyVan.cars.length === 0, 'the van is not in the customer table');

const tied = windowTieBreak();
assert(car(tied, 1)?.checkNumber === '10', 'equal gaps prefer the car that was at the window');
assert(car(tied, 2)?.matchStatus === 'unmatched_visit', 'the other equal-gap car is left unmatched');

const caps = gapCap();
assert(car(caps.within, 1)?.matchStatus === 'matched_weak', '150.000s is a weak match');
assert(car(caps.past, 1)?.matchStatus === 'unmatched_visit', '150.001s is not a match');
assert(caps.past.unmatchedChecks.length === 1, 'the check past 150s is unmatched');
assert(car(caps.confident, 1)?.matchStatus === 'matched', '60.000s is confident');
assert(car(caps.weak, 1)?.matchStatus === 'matched_weak', '60.001s is weak');

const crossed = crossedAssignment();
assert(car(crossed, 1)?.checkNumber === '1', 'optimal assignment gives the 40s gap to visit 1');
assert(car(crossed, 2)?.checkNumber === '2', 'optimal assignment gives the 50s gap to visit 2');

const eligible = laneChecksFromOrders(dec14Orders(), names);
assert(eligible.map(row => row.checkNumber).join(',') === '54,56,70', `eligible checks ${eligible.map(row => row.checkNumber).join(',')}`);
const check54 = eligible.find(row => row.checkNumber === '54');
assert(check54?.itemCount === 4 && check54.items === '4x Add Value', `modifiers are not items: ${check54?.items}`);
assert(check54?.createdAt === '2026-12-14T16:35:45.000Z', 'match clock is the check createdDate');
const lane2 = eligible.find(row => row.checkNumber === '70');
assert(lane2?.hasFood === true, 'kolache counts as food');
assert(!JSON.stringify(eligible).includes('Secret'), 'lane checks do not copy customer or tab names');

assert(parseMatchNotes(undefined) === null, 'missing match_notes is absent');
assert(parseMatchNotes(null) === null, 'null match_notes is absent');
assert(parseMatchNotes('') === null, 'blank match_notes is absent');
assert(parseMatchNotes('exit_estimated_from_window_leave') === 'exit_estimated_from_window_leave', 'a single code is kept');
assert(parseMatchNotes(['recording_review']) === 'recording_review', 'an array of notes is kept');
const parsedVisits = visitsFromPayload({
  visits: [
    { visit_id: 48, first_contact_at: '2026-12-14T16:36:11.600Z', greet_kind: 'window', match_notes: 'exit_estimated_from_window_leave' },
    { visit_id: 46, first_contact_at: '2026-12-14T16:20:00.000Z' },
  ],
  next_cursor: null,
});
assert(parsedVisits?.visits[0].matchNotes === 'exit_estimated_from_window_leave', 'parser reads match_notes');
assert(parsedVisits?.visits[1].matchNotes === null, 'parser allows match_notes to be absent');
assert(matchNoteLabel(null) === null, 'no label when the note is absent');
assert(matchNoteLabel('exit_estimated_from_window_leave') === 'Exit estimated from window leave', 'known note label');
assert(matchNoteLabel('recording_review') === 'Recording review', 'recording review label');
assert(matchNoteLabel('some_future_code') === 'some future code', 'unknown notes stay readable');

const winter = chicagoDayWindow('2026-12-14');
assert(winter?.since === '2026-12-14T06:00:00.000Z', `winter start ${winter?.since}`);
assert(winter?.until === '2026-12-15T05:59:59.999Z', `winter end ${winter?.until}`);
assert(winter?.businessDate === '20261214', 'business date');
const summer = chicagoDayWindow('2026-07-14');
assert(summer?.since === '2026-07-14T05:00:00.000Z', `summer start ${summer?.since}`);
assert(formatChicagoTime('2026-12-14T16:35:45.000Z') === '10:35:45 AM', 'Chicago wall time');
assert(chicagoDayWindow('2026-02-31') === null, 'impossible dates are rejected');

const sample = driveThruFixtureReport();
assert(sample.source === 'sample', 'fixture is labeled sample');
assert(sample.nonCustomer[0]?.visitId === 47 && sample.nonCustomer[0].checkNumber === null, 'sample van has no check');
assert(sample.cars.find(row => row.visitId === 48)?.checkNumber === '54', 'sample #54 is on v48');
assert(sample.unmatchedChecks.some(row => row.checkNumber === '56'), 'sample #56 is unmatched');
assert(sample.cars.find(row => row.visitId === 46)?.matchNotes === null, 'sample car without a note stays blank');
assert(forbiddenKeys(sample).length === 0, `sample leaked ${forbiddenKeys(sample).join(',')}`);

const fcToLeave = [111, 381, 28, 91, 31, 154, 22, 157, 1, 33, 239, 195, 95, 155, 427, 130, 228, 353, 118];
assert(median(fcToLeave) === 130, `prototype median ${median(fcToLeave)}`);

for (const seed of [1, 2, 3, 9]) {
  const rand = mulberry32(seed);
  const cost = Array.from({ length: 6 }, () => Array.from({ length: 6 }, () => Math.floor(rand() * 500)));
  const pairs = minCostAssignment(cost);
  assert(pairs.length === 6, 'square assignment covers every row');
  assert(new Set(pairs.map(pair => pair[1])).size === 6, 'assignment is one-to-one');
  assert(assignmentSum(cost, pairs) === bruteSum(cost), `assignment is optimal for seed ${seed}`);
}

assert(driveThruFixturePreviewAllowed('localhost') === true, 'local sample page');
assert(driveThruFixturePreviewAllowed('boundaries-logbook-application.vercel.app') === false, 'production host has no sample page');
assert(driveThruFixturePreviewAllowed('boundaries-logbook-application-git-cursor-drive-thru-cars-1ebd.vercel.app') === true, 'preview host can show the sample');

const manager: DriveThruDeps['authorize'] = async () => ({ ok: true, principal: { id: 'u', email: 'gm@boundariescoffee.com', role: 'MANAGER' } });

function handlerDeps(fetchImpl: DriveThruDeps['fetch'], authorize: DriveThruDeps['authorize'] = manager): DriveThruDeps {
  return {
    now: () => Date.parse('2026-12-14T18:00:00.000Z'),
    fetch: fetchImpl,
    sleep: async () => {},
    env: {
      cameraBaseUrl: 'https://cameras.example.com',
      cameraToken: 'camera-token',
      toastClientId: 'toast-client',
      toastClientSecret: 'toast-secret',
      littleElmGuid: 'rest-guid',
    },
    authorize,
  };
}

clearDriveThruCaches();
const denied = await handleDriveThru({ method: 'GET', query: { date: '2026-12-14' }, authorization: '' }, handlerDeps(async () => {
  throw new Error('should not fetch');
}, async () => ({ ok: false, status: 401, error: 'unauthorized' })));
assert(denied.status === 401, 'missing session is unauthorized');

const forbidden = await handleDriveThru({ method: 'GET', query: {} }, handlerDeps(async () => {
  throw new Error('should not fetch');
}, async () => ({ ok: false, status: 403, error: 'forbidden' })));
assert(forbidden.status === 403, 'other roles are forbidden');

const wrongStore = await handleDriveThru({ method: 'GET', query: { storeId: 'store-prosper', date: '2026-12-14' } }, handlerDeps(async () => {
  throw new Error('should not fetch');
}));
assert(wrongStore.status === 400, 'Prosper is not a drive-thru store yet');

const future = await handleDriveThru({ method: 'GET', query: { date: '2026-12-15' } }, handlerDeps(async () => {
  throw new Error('should not fetch');
}));
assert(future.status === 400, 'future dates are rejected');

let orderCalls = 0;
let visitCalls = 0;
const routed: DriveThruDeps['fetch'] = async (input, init) => {
  const url = String(input);
  const headers = new Headers(init?.headers);
  if (url.includes('/visits')) {
    visitCalls += 1;
    assert(headers.get('authorization') === 'Bearer camera-token', 'visits use the camera bearer');
    assert(!url.includes('camera-token') && !url.includes('toast-secret'), 'tokens stay out of the visit URL');
    const cursor = new URL(url).searchParams.get('cursor');
    if (!cursor) {
      return new Response(JSON.stringify({
        visits: [
          { visit_id: 47, first_contact_at: '2026-12-14T16:33:19.000Z', greet_kind: 'window', window_arrive_at: '2026-12-14T16:33:30.000Z', window_leave_at: '2026-12-14T16:36:15.000Z', vehicle_note: 'company_van: white', match_notes: 'recording_review' },
          { visit_id: 48, first_contact_at: '2026-12-14T16:36:11.600Z', greet_kind: 'window', window_arrive_at: '2026-12-14T16:36:12.000Z', window_leave_at: '2026-12-14T16:42:33.000Z', match_notes: 'exit_estimated_from_window_leave' },
        ],
        next_cursor: 48,
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    assert(cursor === '48', `cursor followed, got ${cursor}`);
    return new Response(JSON.stringify({
      visits: [{ visit_id: 90, first_contact_at: '2026-12-14T20:00:00.000Z', greet_kind: 'window' }],
      next_cursor: null,
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (url.includes('/authentication/')) {
    assert(headers.get('authorization') === null, 'login does not send the camera token');
    return new Response(JSON.stringify({ token: { accessToken: 'toast-access' } }), { status: 200 });
  }
  if (url.includes('/diningOptions')) {
    assert(headers.get('authorization') === 'Bearer toast-access', 'dining options use the Toast token');
    assert(headers.get('toast-restaurant-external-id') === 'rest-guid', 'restaurant header');
    return new Response(JSON.stringify([
      { guid: 'lane-1', name: 'Lane 1' },
      { guid: 'lane-2', name: 'Lane 2' },
      { guid: 'dd', name: 'DoorDash - Delivery' },
    ]), { status: 200 });
  }
  if (url.includes('/ordersBulk')) {
    orderCalls += 1;
    assert(url.includes('businessDate=20261214'), `orders use the business date, got ${url}`);
    return new Response(JSON.stringify(dec14Orders()), { status: 200 });
  }
  return new Response('nope', { status: 500 });
};

clearDriveThruCaches();
const live = await handleDriveThru({ method: 'GET', query: { date: '2026-12-14', storeId: 'store-elm' } }, handlerDeps(routed));
assert(live.status === 200, `live report status ${live.status} ${JSON.stringify(live.body).slice(0, 180)}`);
const body = JSON.stringify(live.body);
assert(!body.includes('SecretPerson') && !body.includes('SecretTab') && !body.includes('secret@example.com'), 'response has no customer or tab name');
assert(forbiddenKeys(live.body).length === 0, `response keys leaked ${forbiddenKeys(live.body).join(',')}`);
const liveCars = (live.body as { cars?: { visitId: number; checkNumber: string | null; matchNotes: string | null }[] }).cars || [];
assert(liveCars.find(row => row.visitId === 48)?.checkNumber === '54', 'handler assigns #54 to v48');
assert(liveCars.some(row => row.visitId === 90 && row.checkNumber === null), 'second visit page is included');
const liveVans = (live.body as { nonCustomer?: { checkNumber: string | null }[] }).nonCustomer || [];
assert(liveVans.length === 1 && liveVans[0].checkNumber === null, 'handler does not pair the van');
assert(visitCalls === 2, `visits are followed by cursor, calls ${visitCalls}`);
assert(orderCalls === 1, 'one orders page');

const again = await handleDriveThru({ method: 'GET', query: { date: '2026-12-14', storeId: 'store-elm' } }, handlerDeps(routed));
assert(again.status === 200, 'cached checks still return a report');
assert(orderCalls === 1, 'Toast orders are not pulled again inside the short cache');
assert(visitCalls === 4, 'visits are re-pulled even when checks are cached');

const refreshed = await handleDriveThru({ method: 'GET', query: { date: '2026-12-14', refresh: '1' } }, handlerDeps(routed));
assert(refreshed.status === 200 && orderCalls === 2, 'refresh pulls Toast again');

console.log('drive-thru match: van exclusion, 150s cap, window tie-break, notes, eligibility: ok');
