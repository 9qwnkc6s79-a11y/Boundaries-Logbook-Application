/**
 * First Saturday-close count. No earlier baseline.
 * Business dates are America/Chicago calendar days, not UTC.
 * The Wednesday mid-week count is a different cadence and is not this due date.
 */
export const FIRST_WEEKLY_COUNT = '2026-12-12';

export function chicagoYmd(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

/** Weekday of a business date. 0 = Sunday … 6 = Saturday. The calendar day itself, not the machine timezone. */
export function weekdayIndex(ymd: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return null;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(utc.getTime())) return null;
  return utc.getUTCDay();
}

export function isSaturdayYmd(ymd: string): boolean {
  return weekdayIndex(ymd) === 6;
}

export function addCalendarDays(ymd: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  utc.setUTCDate(utc.getUTCDate() + days);
  return utc.toISOString().slice(0, 10);
}

/** Saturday on or before this business date. */
export function saturdayOnOrBefore(ymd: string): string | null {
  const dow = weekdayIndex(ymd);
  if (dow === null) return null;
  const back = (dow + 1) % 7;
  return addCalendarDays(ymd, -back);
}

export interface CountWeek {
  /** Opening Saturday close, inclusive. */
  start: string;
  /** Next Saturday close, inclusive. */
  end: string;
}

/**
 * Variance week is one Saturday close through the next Saturday close.
 * The first full week is Dec 12–19, 2026.
 * A Saturday after the first count closes the week that opened the previous Saturday.
 * The opening Saturday, and every day until the next Saturday, belongs to the week that Saturday opened.
 */
export function countVarianceWeek(ymd: string): CountWeek | null {
  if (weekdayIndex(ymd) === null || ymd < FIRST_WEEKLY_COUNT) return null;
  if (isSaturdayYmd(ymd) && ymd > FIRST_WEEKLY_COUNT) {
    return { start: addCalendarDays(ymd, -7), end: ymd };
  }
  const start = isSaturdayYmd(ymd) ? ymd : saturdayOnOrBefore(ymd);
  if (!start || start < FIRST_WEEKLY_COUNT) return null;
  return { start, end: addCalendarDays(start, 7) };
}

export type WeeklyCountKind = 'before' | 'due' | 'overdue' | 'scheduled';

export interface WeeklyCountState {
  kind: WeeklyCountKind;
  /** Saturday the count is due, overdue, or next. */
  due: string;
  week: CountWeek | null;
}

/**
 * Due on Saturday at close, starting Dec 12.
 * Overdue on a later business date when that Saturday has no count.
 * A count satisfies the Saturday only when its date is that Saturday.
 */
export function weeklyCountState(todayYmd: string, countedDates: readonly string[] = []): WeeklyCountState {
  if (weekdayIndex(todayYmd) === null || todayYmd < FIRST_WEEKLY_COUNT) {
    return { kind: 'before', due: FIRST_WEEKLY_COUNT, week: null };
  }
  const week = countVarianceWeek(todayYmd);
  const counted = new Set(countedDates);
  if (isSaturdayYmd(todayYmd)) {
    return { kind: 'due', due: todayYmd, week };
  }
  const opened = week?.start || FIRST_WEEKLY_COUNT;
  if (!counted.has(opened)) {
    return { kind: 'overdue', due: opened, week };
  }
  return { kind: 'scheduled', due: week?.end || addCalendarDays(opened, 7), week };
}

function formatMonthDay(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utc.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Show a stored business date without letting UTC midnight shift the weekday. */
export function formatBusinessDate(ymd: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return ymd;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utc.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * A typed number, including 0. Blank, dash, or junk is not a count.
 * Never coerce an empty box to 0.
 */
export function parseExplicitCount(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (trimmed === '' || trimmed === '—' || trimmed === '-' || trimmed === '.' || trimmed === '+') return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return null;
  return value;
}

export function missingCountIds(itemIds: string[], draft: Record<string, string>): string[] {
  return itemIds.filter(id => parseExplicitCount(draft[id]) === null);
}

/** Null when any non-empty draft value is not a real number. Blank keys are omitted. */
export function countsFromDraft(draft: Record<string, string>): Record<string, number> | null {
  const counts: Record<string, number> = {};
  for (const [id, raw] of Object.entries(draft)) {
    if (raw === undefined || String(raw).trim() === '') continue;
    const value = parseExplicitCount(raw);
    if (value === null) return null;
    counts[id] = value;
  }
  return counts;
}

export function countDueLabel(todayYmd: string = chicagoYmd(), countedDates: readonly string[] = []): string {
  const state = weeklyCountState(todayYmd, countedDates);
  if (state.kind === 'before') {
    return 'First Saturday count is Dec 12, 2026, after close. Enter every item. A blank line is not zero.';
  }
  const weekLabel = state.week ? `${formatMonthDay(state.week.start)}–${formatMonthDay(state.week.end)}` : '';
  if (state.kind === 'due') {
    const role = state.due === FIRST_WEEKLY_COUNT ? 'opens' : 'closes';
    return `Saturday count is due at close. This count ${role} the week of ${weekLabel}. Enter every item. A blank line is not zero.`;
  }
  if (state.kind === 'overdue') {
    return `Saturday count (${formatMonthDay(state.due)}) is overdue. File it on the Inventory tab. A blank line is not zero.`;
  }
  return `Weekly count is due Saturday at close (${formatMonthDay(state.due)}). Week of ${weekLabel}. A blank line is not zero.`;
}
