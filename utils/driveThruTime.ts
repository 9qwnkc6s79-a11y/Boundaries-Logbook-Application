/**
 * America/Chicago instants for the drive-thru day window.
 * Toast businessDate is the Chicago calendar date (YYYYMMDD).
 * Camera visits are pulled for that same local day, inclusive, in UTC.
 */

export const DRIVE_THRU_TZ = 'America/Chicago';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function zoneOffsetMs(timeZone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  const hour = get('hour') === 24 ? 0 : get('hour');
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
  return asUTC - date.getTime();
}

export function chicagoIsoDate(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DRIVE_THRU_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** YYYY-MM-DD wall time in Chicago, as a UTC ISO string. Null when the date is not real. */
export function chicagoDateTimeIso(isoDate: string, hour: number, minute = 0, second = 0): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  const utcGuess = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const offset1 = zoneOffsetMs(DRIVE_THRU_TZ, utcGuess);
  const adjusted = new Date(utcGuess.getTime() - offset1);
  const offset2 = zoneOffsetMs(DRIVE_THRU_TZ, adjusted);
  return new Date(utcGuess.getTime() - offset2).toISOString();
}

export interface ChicagoDayWindow {
  since: string;
  until: string;
  businessDate: string;
}

/**
 * Inclusive camera window for one Chicago calendar date.
 * `until` is 1 ms before the next local midnight so a car at exactly
 * midnight is not counted on both days.
 */
export function chicagoDayWindow(isoDate: string): ChicagoDayWindow | null {
  const since = chicagoDateTimeIso(isoDate, 0, 0, 0);
  if (!since) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return null;
  const next = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1));
  const nextIso = `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
  const nextStart = chicagoDateTimeIso(nextIso, 0, 0, 0);
  if (!nextStart) return null;
  return {
    since,
    until: new Date(Date.parse(nextStart) - 1).toISOString(),
    businessDate: `${match[1]}${match[2]}${match[3]}`,
  };
}

export function formatChicagoTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: DRIVE_THRU_TZ,
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

export function formatGapSeconds(gapS: number | null | undefined): string {
  if (gapS === null || gapS === undefined || !Number.isFinite(gapS)) return '—';
  const sign = gapS > 0 ? '+' : '';
  return `${sign}${gapS.toFixed(1)}s`;
}

export function formatSeconds(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  if (abs < 60) return `${sign}${abs}s`;
  const minutes = Math.floor(abs / 60);
  const seconds = abs % 60;
  return `${sign}${minutes}m ${seconds.toString().padStart(2, '0')}s`;
}
