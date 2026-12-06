/** First live Sunday count. No Dec 6 baseline. */
export const FIRST_SUNDAY_COUNT = '2026-12-13';

export function chicagoYmd(now: Date = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

export function isSundayYmd(ymd: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!match) return false;
  const utc = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return utc.getUTCDay() === 0;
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

export function countDueLabel(todayYmd: string = chicagoYmd()): string {
  if (todayYmd < FIRST_SUNDAY_COUNT) {
    return 'First Sunday count is Dec 13, 2026, after close. Enter every item. A blank line is not zero.';
  }
  if (isSundayYmd(todayYmd)) {
    return 'Sunday count is due at close. Enter every item. A blank line is not zero.';
  }
  return 'Weekly count is due Sunday at close. A blank line is not zero.';
}
