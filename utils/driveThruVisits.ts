/**
 * Normalize a camera GET /visits page into matcher visits.
 * Unknown fields are dropped. match_notes may be missing.
 */

import type { CameraVisit } from './driveThruMatch.js';

export interface VisitsPage {
  visits: CameraVisit[];
  nextCursor: string | null;
}

function isoOrNull(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function numOrNull(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function greetKind(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (clean === 'walkup' || clean === 'window') return clean;
  return null;
}

/** One code, a comma-separated list, or an array. Empty and missing become null. */
export function parseMatchNotes(value: unknown): string | null {
  const parts: string[] = [];
  const push = (item: unknown) => {
    if (typeof item !== 'string') return;
    const clean = item.replace(/\s+/g, ' ').trim();
    if (clean) parts.push(clean.slice(0, 80));
  };
  if (Array.isArray(value)) value.forEach(push);
  else push(value);
  if (parts.length === 0) return null;
  return parts.join(', ').slice(0, 180);
}

function cursorOf(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  if (typeof value === 'string' && value.trim()) return value.trim();
  return null;
}

function visitFromUnknown(raw: unknown): CameraVisit | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = numOrNull(row.visit_id ?? row.visitId);
  if (id === null || !Number.isInteger(id)) return null;
  const note = row.vehicle_note ?? row.vehicleNote;
  return {
    visitId: id,
    enteredAt: isoOrNull(row.entered_at ?? row.enteredAt),
    firstContactAt: isoOrNull(row.first_contact_at ?? row.firstContactAt),
    greetKind: greetKind(row.greet_kind ?? row.greetKind),
    windowArriveAt: isoOrNull(row.window_arrive_at ?? row.windowArriveAt),
    windowLeaveAt: isoOrNull(row.window_leave_at ?? row.windowLeaveAt),
    exitAt: isoOrNull(row.exit_at ?? row.exitAt),
    totalTripS: numOrNull(row.total_trip_s ?? row.totalTripS),
    waitToGreetS: numOrNull(row.wait_to_greet_s ?? row.waitToGreetS),
    matchConfidence: typeof row.match_confidence === 'string' ? row.match_confidence : null,
    vehicleNote: typeof note === 'string' && note.trim() ? note.trim().slice(0, 180) : null,
    matchNotes: parseMatchNotes(row.match_notes ?? row.matchNotes),
  };
}

/** Null when the body is not a visits page, so the caller can fail instead of matching nothing. */
export function visitsFromPayload(body: unknown): VisitsPage | null {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  if (!Array.isArray(record.visits)) return null;
  const visits: CameraVisit[] = [];
  for (const raw of record.visits) {
    const visit = visitFromUnknown(raw);
    if (visit) visits.push(visit);
  }
  return { visits, nextCursor: cursorOf(record.next_cursor ?? record.nextCursor) };
}
