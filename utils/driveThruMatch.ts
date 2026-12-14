/**
 * Match Little Elm drive-thru camera visits to Toast checks.
 *
 * Port of the Dec 14 2026 prototype rules:
 * 1. One-to-one assignment that minimizes the sum of absolute gaps.
 *    Gap = check.createdDate - visit.first_contact_at.
 * 2. |gap| <= 60s is confident. 60–150s is weak. Nothing matches past 150s.
 * 3. Visits with a vehicle_note (company van and other non-customer cars)
 *    are excluded from matching. They are listed separately and are not
 *    paired to a check. Nearby lane checks stay eligible for customer cars.
 * 4. When two assignments have the same total gap, prefer the visit that
 *    was at the window (window_arrive_at .. window_leave_at) when the
 *    check was created.
 *
 * This module does not fetch and does not see customer names.
 */

export const CONFIDENT_GAP_MS = 60_000;
export const MAX_GAP_MS = 150_000;
const FORBIDDEN_COST = 1_000_000_000_000;

export interface CameraVisit {
  visitId: number;
  enteredAt: string | null;
  firstContactAt: string | null;
  greetKind: string | null;
  windowArriveAt: string | null;
  windowLeaveAt: string | null;
  exitAt: string | null;
  totalTripS: number | null;
  waitToGreetS: number | null;
  matchConfidence: string | null;
  vehicleNote: string | null;
  matchNotes: string | null;
}

export interface LaneCheck {
  id: string;
  checkNumber: string;
  createdAt: string;
  total: number;
  itemCount: number;
  items: string;
  hasFood: boolean;
}

export type CarMatchStatus = 'matched' | 'matched_weak' | 'unmatched_visit' | 'non_customer';

export interface DriveThruRow {
  visitId: number;
  enteredAt: string | null;
  firstContactAt: string | null;
  greetKind: string | null;
  windowArriveAt: string | null;
  windowLeaveAt: string | null;
  exitAt: string | null;
  totalTripS: number | null;
  waitToGreetS: number | null;
  fcToLeaveS: number | null;
  arriveToLeaveS: number | null;
  checkNumber: string | null;
  checkCreatedAt: string | null;
  checkTotal: number | null;
  itemCount: number | null;
  items: string | null;
  hasFood: boolean | null;
  gapS: number | null;
  matchStatus: CarMatchStatus;
  matchLabel: string;
  reviewNote: string | null;
  vehicleNote: string | null;
  /** Camera match_notes, unchanged. Null when the visit did not send one. */
  matchNotes: string | null;
}

export interface UnmatchedCheckRow {
  checkNumber: string;
  createdAt: string;
  total: number;
  itemCount: number;
  items: string;
  hasFood: boolean;
  reviewNote: string | null;
}

export interface TimingGroup {
  id: string;
  label: string;
  n: number;
  medianFcToLeaveS: number | null;
  medianArriveToLeaveS: number | null;
}

export interface DriveThruSummary {
  cars: number;
  matched: number;
  matchedPct: number | null;
  confident: number;
  confidentPct: number | null;
  eligibleChecks: number;
  unmatchedChecks: number;
  nonCustomer: number;
  avgTicket: number | null;
  medianFcToLeaveS: number | null;
  medianArriveToLeaveS: number | null;
  smallSample: boolean;
  groups: TimingGroup[];
}

export interface DriveThruReport {
  ok: true;
  storeId: string;
  storeLabel: string;
  date: string;
  timezone: 'America/Chicago';
  source: 'live' | 'sample';
  sampleLabel: string | null;
  summary: DriveThruSummary;
  cars: DriveThruRow[];
  nonCustomer: DriveThruRow[];
  unmatchedChecks: UnmatchedCheckRow[];
}

const FOOD_RE = /taco|kolache|croissant|muffin/i;

export function itemsHaveFood(items: string): boolean {
  return FOOD_RE.test(items);
}

export function isNonCustomerVehicle(note: string | null | undefined): boolean {
  return typeof note === 'string' && note.trim().length > 0;
}

const MATCH_NOTE_LABELS: Record<string, string> = {
  exit_estimated_from_window_leave: 'Exit estimated from window leave',
  recording_review: 'Recording review',
};

/** Short label for a camera match_notes value. Null when the visit had none. */
export function matchNoteLabel(note: string | null | undefined): string | null {
  if (!note || !note.trim()) return null;
  const parts = note.split(/[,|]/).map(part => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  return parts.map(part => MATCH_NOTE_LABELS[part] || part.replace(/_/g, ' ')).join(' · ');
}

function msOf(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const value = Date.parse(iso);
  return Number.isFinite(value) ? value : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function pct(part: number, whole: number): number | null {
  if (whole <= 0) return null;
  return Math.round((part / whole) * 1000) / 10;
}

/** Even counts average the two middle values, matching the prototype's median. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return round1(sorted[mid]);
  return round1((sorted[mid - 1] + sorted[mid]) / 2);
}

export function atWindowWhen(visit: CameraVisit, createdMs: number): boolean {
  const arrive = msOf(visit.windowArriveAt);
  const leave = msOf(visit.windowLeaveAt);
  if (arrive === null || leave === null) return false;
  return createdMs >= arrive && createdMs <= leave;
}

/**
 * Minimum-cost one-to-one assignment (Kuhn–Munkres).
 * Every row is assigned when the matrix is non-empty. Callers encode
 * "no match" as a large finite cost and drop those pairs afterward.
 * Costs must be finite numbers.
 */
export function minCostAssignment(cost: number[][]): Array<[number, number]> {
  const rows = cost.length;
  const cols = rows === 0 ? 0 : cost[0].length;
  if (rows === 0 || cols === 0) return [];
  for (const row of cost) {
    if (row.length !== cols || row.some(value => !Number.isFinite(value))) {
      throw new Error('assignment cost matrix must be rectangular and finite');
    }
  }
  if (rows > cols) {
    const transposed = Array.from({ length: cols }, (_, col) => cost.map(row => row[col]));
    return minCostAssignment(transposed).map(([col, row]) => [row, col] as [number, number]);
  }

  const n = rows;
  const m = cols;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(m + 1).fill(0);
  const p = new Array<number>(m + 1).fill(0);
  const way = new Array<number>(m + 1).fill(0);
  const guardMax = (n + 1) * (m + 1) + 2;

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(m + 1).fill(Number.POSITIVE_INFINITY);
    const used = new Array<boolean>(m + 1).fill(false);
    let guard = 0;
    do {
      if (++guard > guardMax) throw new Error('assignment did not finish');
      used[j0] = true;
      const i0 = p[j0];
      let delta = Number.POSITIVE_INFINITY;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  const pairs: Array<[number, number]> = [];
  for (let j = 1; j <= m; j++) {
    if (p[j] !== 0) pairs.push([p[j] - 1, j - 1]);
  }
  return pairs;
}

interface IndexedVisit {
  visit: CameraVisit;
  index: number;
}

interface IndexedCheck {
  check: LaneCheck;
  index: number;
}

function gapMs(visit: CameraVisit, createdMs: number): number | null {
  const fc = msOf(visit.firstContactAt);
  if (fc === null) return null;
  return createdMs - fc;
}

function pairAllowed(
  visits: IndexedVisit[],
  checks: IndexedCheck[],
  allow: (visit: CameraVisit, check: LaneCheck, createdMs: number) => boolean,
  score: (visit: CameraVisit, check: LaneCheck, createdMs: number) => number,
): Array<{ visit: IndexedVisit; check: IndexedCheck }> {
  if (visits.length === 0 || checks.length === 0) return [];
  const created = checks.map(row => msOf(row.check.createdAt));
  const matrix = visits.map(visit => checks.map((check, col) => {
    const createdMs = created[col];
    if (createdMs === null || !allow(visit.visit, check.check, createdMs)) return FORBIDDEN_COST;
    const value = score(visit.visit, check.check, createdMs);
    if (!Number.isFinite(value) || value < 0 || value >= FORBIDDEN_COST) return FORBIDDEN_COST;
    return value;
  }));
  const chosen: Array<{ visit: IndexedVisit; check: IndexedCheck }> = [];
  for (const [row, col] of minCostAssignment(matrix)) {
    if (matrix[row][col] >= FORBIDDEN_COST) continue;
    chosen.push({ visit: visits[row], check: checks[col] });
  }
  return chosen;
}

function timingSeconds(fromIso: string | null, toIso: string | null): number | null {
  const from = msOf(fromIso);
  const to = msOf(toIso);
  if (from === null || to === null) return null;
  return round1((to - from) / 1000);
}

function safeNote(value: string | null): string | null {
  if (!value) return null;
  const clean = value.replace(/\s+/g, ' ').trim().slice(0, 180);
  if (!clean) return null;
  if (clean.includes('@') || /\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b/.test(clean)) return null;
  return clean;
}

function checkLabel(check: LaneCheck): string {
  return check.checkNumber ? `#${check.checkNumber}` : 'a lane check';
}

function nearestCheckNote(visit: CameraVisit, checks: LaneCheck[], taken: Set<string>): string | null {
  const fc = msOf(visit.firstContactAt);
  if (fc === null || checks.length === 0) return null;
  let best: { gap: number; check: LaneCheck } | null = null;
  for (const check of checks) {
    const created = msOf(check.createdAt);
    if (created === null) continue;
    const gap = created - fc;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { gap, check };
  }
  if (!best) return null;
  const seconds = round1(Math.abs(best.gap) / 1000);
  const owned = taken.has(best.check.id) ? ', already matched to another car' : '';
  return `Nearest lane check is ${seconds.toFixed(1)}s away (${checkLabel(best.check)}${owned}).`;
}

function nearestVisitNote(check: LaneCheck, visits: CameraVisit[], taken: Set<number>): string | null {
  const created = msOf(check.createdAt);
  if (created === null) return null;
  let best: { gap: number; visit: CameraVisit } | null = null;
  for (const visit of visits) {
    const gap = gapMs(visit, created);
    if (gap === null) continue;
    if (!best || Math.abs(gap) < Math.abs(best.gap)) best = { gap, visit };
  }
  if (!best) return null;
  const seconds = round1(Math.abs(best.gap) / 1000);
  const owned = taken.has(best.visit.visitId) ? ', already matched to another check' : '';
  return `Nearest customer car is ${seconds.toFixed(1)}s away (visit ${best.visit.visitId}${owned}).`;
}

function rowBase(visit: CameraVisit): Pick<
  DriveThruRow,
  'visitId' | 'enteredAt' | 'firstContactAt' | 'greetKind' | 'windowArriveAt' | 'windowLeaveAt' | 'exitAt' | 'totalTripS' | 'waitToGreetS' | 'fcToLeaveS' | 'arriveToLeaveS' | 'vehicleNote' | 'matchNotes'
> {
  return {
    visitId: visit.visitId,
    enteredAt: visit.enteredAt,
    firstContactAt: visit.firstContactAt,
    greetKind: visit.greetKind,
    windowArriveAt: visit.windowArriveAt,
    windowLeaveAt: visit.windowLeaveAt,
    exitAt: visit.exitAt,
    totalTripS: visit.totalTripS,
    waitToGreetS: visit.waitToGreetS,
    fcToLeaveS: timingSeconds(visit.firstContactAt, visit.windowLeaveAt),
    arriveToLeaveS: timingSeconds(visit.windowArriveAt, visit.windowLeaveAt),
    vehicleNote: safeNote(visit.vehicleNote),
    matchNotes: safeNote(visit.matchNotes),
  };
}

function matchedFields(visit: CameraVisit, check: LaneCheck): Pick<
  DriveThruRow,
  'checkNumber' | 'checkCreatedAt' | 'checkTotal' | 'itemCount' | 'items' | 'hasFood' | 'gapS' | 'matchStatus' | 'matchLabel'
> {
  const created = msOf(check.createdAt);
  const gap = created === null ? null : gapMs(visit, created);
  const gapS = gap === null ? null : round1(gap / 1000);
  const abs = gap === null ? Number.POSITIVE_INFINITY : Math.abs(gap);
  const confident = abs <= CONFIDENT_GAP_MS;
  return {
    checkNumber: check.checkNumber || null,
    checkCreatedAt: check.createdAt,
    checkTotal: check.total,
    itemCount: check.itemCount,
    items: check.items,
    hasFood: check.hasFood,
    gapS,
    matchStatus: confident ? 'matched' : 'matched_weak',
    matchLabel: confident ? 'Confident' : 'Weak',
  };
}

function emptyCheckFields(): Pick<
  DriveThruRow,
  'checkNumber' | 'checkCreatedAt' | 'checkTotal' | 'itemCount' | 'items' | 'hasFood' | 'gapS'
> {
  return {
    checkNumber: null,
    checkCreatedAt: null,
    checkTotal: null,
    itemCount: null,
    items: null,
    hasFood: null,
    gapS: null,
  };
}

function byTime(iso: string | null, visitId: number): number {
  const time = msOf(iso);
  return time === null ? Number.POSITIVE_INFINITY : time + visitId / 1_000_000;
}

function groupOf(id: string, label: string, rows: DriveThruRow[]): TimingGroup {
  return {
    id,
    label,
    n: rows.length,
    medianFcToLeaveS: median(rows.map(row => row.fcToLeaveS).filter((value): value is number => value !== null)),
    medianArriveToLeaveS: median(rows.map(row => row.arriveToLeaveS).filter((value): value is number => value !== null)),
  };
}

function summarize(cars: DriveThruRow[], eligibleCount: number, unmatchedCount: number, nonCustomerCount: number): DriveThruSummary {
  const matched = cars.filter(row => row.matchStatus === 'matched' || row.matchStatus === 'matched_weak');
  const confident = cars.filter(row => row.matchStatus === 'matched');
  const tickets = matched.map(row => row.checkTotal).filter((value): value is number => value !== null);
  const itemCount = (row: DriveThruRow) => row.itemCount ?? -1;
  return {
    cars: cars.length,
    matched: matched.length,
    matchedPct: pct(matched.length, cars.length),
    confident: confident.length,
    confidentPct: pct(confident.length, cars.length),
    eligibleChecks: eligibleCount,
    unmatchedChecks: unmatchedCount,
    nonCustomer: nonCustomerCount,
    avgTicket: tickets.length ? Math.round((tickets.reduce((sum, value) => sum + value, 0) / tickets.length) * 100) / 100 : null,
    medianFcToLeaveS: median(matched.map(row => row.fcToLeaveS).filter((value): value is number => value !== null)),
    medianArriveToLeaveS: median(matched.map(row => row.arriveToLeaveS).filter((value): value is number => value !== null)),
    smallSample: matched.length < 30,
    groups: [
      groupOf('items-1', '1 item', matched.filter(row => itemCount(row) === 1)),
      groupOf('items-2', '2 items', matched.filter(row => itemCount(row) === 2)),
      groupOf('items-3', '3+ items', matched.filter(row => itemCount(row) >= 3)),
      groupOf('food', 'With food', matched.filter(row => row.hasFood === true)),
      groupOf('no-food', 'No food', matched.filter(row => row.hasFood === false)),
      groupOf('walkup', 'Walkup greet', matched.filter(row => row.greetKind === 'walkup')),
      groupOf('window', 'Window greet', matched.filter(row => row.greetKind === 'window')),
    ],
  };
}

export interface MatchInput {
  storeId: string;
  storeLabel: string;
  date: string;
  source?: 'live' | 'sample';
  sampleLabel?: string | null;
  visits: CameraVisit[];
  checks: LaneCheck[];
}

/**
 * Assign lane checks to visits. `checks` must already be the eligible set
 * (Lane 1/Lane 2, in store, total > 0, not voided or deleted).
 */
export function matchDriveThru(input: MatchInput): DriveThruReport {
  const seenVisits = new Set<number>();
  const visits: CameraVisit[] = [];
  for (const visit of input.visits) {
    if (!Number.isFinite(visit.visitId) || seenVisits.has(visit.visitId)) continue;
    seenVisits.add(visit.visitId);
    visits.push(visit);
  }
  const seenChecks = new Set<string>();
  const checks: LaneCheck[] = [];
  for (const check of input.checks) {
    if (!check.id || seenChecks.has(check.id) || msOf(check.createdAt) === null) continue;
    seenChecks.add(check.id);
    checks.push(check);
  }

  const nonCustomer = visits.filter(visit => isNonCustomerVehicle(visit.vehicleNote));
  const customers = visits.filter(visit => !isNonCustomerVehicle(visit.vehicleNote));

  // Non-customer vehicles are not assigned a check, even when a check was
  // created while they sat at the window. Those checks stay in this pool.
  const matchableCustomers = customers.filter(visit => msOf(visit.firstContactAt) !== null);
  const customerPairs = pairAllowed(
    matchableCustomers.map((visit, index) => ({ visit, index })),
    checks.map((check, index) => ({ check, index })),
    (visit, _check, createdMs) => {
      const gap = gapMs(visit, createdMs);
      return gap !== null && Math.abs(gap) <= MAX_GAP_MS;
    },
    (visit, _check, createdMs) => {
      const gap = gapMs(visit, createdMs);
      const abs = gap === null ? FORBIDDEN_COST : Math.abs(gap);
      // 1 ms of gap outweighs the window preference. Equal gaps prefer the car at the window.
      return abs * 2 + (atWindowWhen(visit, createdMs) ? 0 : 1);
    },
  );
  const customerByVisit = new Map(customerPairs.map(pair => [pair.visit.visit.visitId, pair.check.check]));
  const takenCheckIds = new Set<string>(customerPairs.map(pair => pair.check.check.id));
  const takenVisitIds = new Set<number>(customerPairs.map(pair => pair.visit.visit.visitId));

  const cars: DriveThruRow[] = customers.map(visit => {
    const check = customerByVisit.get(visit.visitId) || null;
    if (check) {
      return {
        ...rowBase(visit),
        ...matchedFields(visit, check),
        reviewNote: null,
      };
    }
    return {
      ...rowBase(visit),
      ...emptyCheckFields(),
      matchStatus: 'unmatched_visit',
      matchLabel: 'No Toast check found',
      reviewNote: nearestCheckNote(visit, checks, takenCheckIds),
    };
  });
  cars.sort((a, b) => byTime(a.firstContactAt, a.visitId) - byTime(b.firstContactAt, b.visitId));

  const nonCustomerRows: DriveThruRow[] = nonCustomer.map(visit => ({
    ...rowBase(visit),
    ...emptyCheckFields(),
    matchStatus: 'non_customer' as const,
    matchLabel: 'Non-customer vehicle',
    reviewNote: null,
  }));
  nonCustomerRows.sort((a, b) => byTime(a.firstContactAt || a.windowArriveAt, a.visitId) - byTime(b.firstContactAt || b.windowArriveAt, b.visitId));

  const unmatchedChecks: UnmatchedCheckRow[] = checks
    .filter(check => !takenCheckIds.has(check.id))
    .map(check => ({
      checkNumber: check.checkNumber,
      createdAt: check.createdAt,
      total: check.total,
      itemCount: check.itemCount,
      items: check.items,
      hasFood: check.hasFood,
      reviewNote: nearestVisitNote(check, customers, takenVisitIds),
    }))
    .sort((a, b) => (msOf(a.createdAt) ?? 0) - (msOf(b.createdAt) ?? 0));

  return {
    ok: true,
    storeId: input.storeId,
    storeLabel: input.storeLabel,
    date: input.date,
    timezone: 'America/Chicago',
    source: input.source ?? 'live',
    sampleLabel: input.sampleLabel ?? null,
    summary: summarize(cars, checks.length, unmatchedChecks.length, nonCustomerRows.length),
    cars,
    nonCustomer: nonCustomerRows,
    unmatchedChecks,
  };
}
