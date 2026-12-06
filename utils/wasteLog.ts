/**
 * Nightly waste log. Separate from foodClosingWaste (leftover qty + waste qty
 * on bakery and taco rows). Those rows stay as they are.
 */

export const WASTE_SHIFTS = ['open', 'mid', 'close'] as const;
export type WasteShift = (typeof WASTE_SHIFTS)[number];

export const WASTE_REASONS = [
  { id: 'expired', label: 'Expired / past hold time' },
  { id: 'spilled', label: 'Spilled or dropped' },
  { id: 'remake_wrong_order', label: 'Remake, wrong order' },
  { id: 'remake_quality', label: 'Remake, quality' },
  { id: 'overproduction', label: 'Overproduction (unsold at close)' },
  { id: 'staff_meal', label: 'Staff meal / comp' },
  { id: 'equipment_failure', label: 'Equipment or temp failure' },
  { id: 'damaged_delivery', label: 'Damaged on delivery' },
  { id: 'training', label: 'Training' },
  { id: 'other', label: 'Other' },
] as const;

export type WasteReason = (typeof WASTE_REASONS)[number]['id'];

const REASON_IDS = new Set<string>(WASTE_REASONS.map(reason => reason.id));

export interface WasteLogEntry {
  id: string;
  storeId: string;
  businessDate: string;
  shift: WasteShift;
  itemId: string;
  itemName: string;
  qty: number;
  unit: string;
  reason: WasteReason;
  note?: string;
  loggedBy: string;
  loggedByName?: string;
  loggedAt: string;
  /** Copied from the item when the line was saved. */
  unitCost?: number;
  /** qty * unitCost, present only when unit cost is set. */
  wasteCost?: number;
}

export interface WasteLogDay {
  storeId: string;
  businessDate: string;
  nothingWasted: boolean;
  nothingWastedBy?: string;
  nothingWastedByName?: string;
  nothingWastedAt?: string;
  entries: WasteLogEntry[];
}

export function wasteReasonLabel(reason: string | undefined): string {
  return WASTE_REASONS.find(row => row.id === reason)?.label || reason || '';
}

export function wasteLineKey(entry: { itemId: string; reason: string; shift: string }): string {
  return `${entry.shift}:${entry.itemId}:${entry.reason}`;
}

export function wasteEntryId(entry: { storeId: string; businessDate: string; shift: string; itemId: string; reason: string }): string {
  return `waste-${entry.storeId}-${entry.businessDate}-${entry.shift}-${entry.itemId}-${entry.reason}`;
}

/** Dollars, two decimals, only when both qty and unit cost are real numbers. */
export function wasteCostFor(qty: number, unitCost: number | null | undefined): number | undefined {
  if (typeof unitCost !== 'number' || !Number.isFinite(unitCost)) return undefined;
  if (!Number.isFinite(qty)) return undefined;
  return Math.round(qty * unitCost * 100) / 100;
}

export function entryError(entry: Partial<WasteLogEntry>): string | null {
  if (!entry.itemId || !entry.itemName) return 'Pick an item.';
  if (typeof entry.qty !== 'number' || !Number.isFinite(entry.qty) || entry.qty <= 0) return 'Enter a quantity greater than 0.';
  if (!entry.unit) return 'This item has no count unit.';
  if (!entry.reason || !REASON_IDS.has(entry.reason)) return 'Pick a reason.';
  if (!entry.shift || !(WASTE_SHIFTS as readonly string[]).includes(entry.shift)) return 'Pick a shift.';
  if (entry.reason === 'other' && !(entry.note || '').trim()) return 'A note is required when the reason is Other.';
  return null;
}

export function dayIsFiled(day: WasteLogDay | undefined | null): boolean {
  if (!day) return false;
  if (day.nothingWasted && day.entries.length === 0) return true;
  if (day.entries.length === 0) return false;
  return day.entries.every(entry => entryError(entry) === null);
}

export interface NightlyWasteGate {
  ready: boolean;
  filed: boolean;
}

/** Closing checklist blocks until the night is filed or "Nothing wasted" is tapped. Loading blocks too. */
export function nightlyWasteBlocksSubmit(gate: NightlyWasteGate | null): boolean {
  if (!gate || !gate.ready) return true;
  return !gate.filed;
}

function dayIndex(days: WasteLogDay[], businessDate: string): number {
  return days.findIndex(day => day.businessDate === businessDate);
}

export function upsertWasteEntry(days: WasteLogDay[], entry: WasteLogEntry): { days: WasteLogDay[]; error: string | null } {
  const error = entryError(entry);
  if (error) return { days, error };
  const next = days.map(day => ({ ...day, entries: day.entries.slice() }));
  let idx = dayIndex(next, entry.businessDate);
  if (idx === -1) {
    next.push({
      storeId: entry.storeId,
      businessDate: entry.businessDate,
      nothingWasted: false,
      entries: [],
    });
    idx = next.length - 1;
  }
  const day = next[idx];
  const key = wasteLineKey(entry);
  const line = day.entries.findIndex(row => wasteLineKey(row) === key);
  const saved: WasteLogEntry = {
    ...entry,
    id: wasteEntryId(entry),
    note: entry.reason === 'other' ? (entry.note || '').trim() : (entry.note || '').trim() || undefined,
    wasteCost: wasteCostFor(entry.qty, entry.unitCost),
  };
  if (saved.wasteCost === undefined) delete saved.wasteCost;
  if (!saved.note) delete saved.note;
  if (saved.unitCost === undefined) delete saved.unitCost;
  if (line === -1) day.entries.push(saved);
  else day.entries[line] = saved;
  day.nothingWasted = false;
  delete day.nothingWastedBy;
  delete day.nothingWastedByName;
  delete day.nothingWastedAt;
  return { days: next, error: null };
}

export function removeWasteEntry(days: WasteLogDay[], businessDate: string, entryId: string): WasteLogDay[] {
  return days.map(day => {
    if (day.businessDate !== businessDate) return day;
    return { ...day, entries: day.entries.filter(entry => entry.id !== entryId) };
  }).filter(day => day.entries.length > 0 || day.nothingWasted);
}

export function markNothingWasted(
  days: WasteLogDay[],
  marker: { storeId: string; businessDate: string; by: string; byName?: string; at: string },
): { days: WasteLogDay[]; error: string | null } {
  const next = days.map(day => ({ ...day, entries: day.entries.slice() }));
  const idx = dayIndex(next, marker.businessDate);
  if (idx !== -1 && next[idx].entries.length > 0) {
    return { days, error: 'This night already has waste lines. Remove them before tapping Nothing wasted.' };
  }
  const day: WasteLogDay = {
    storeId: marker.storeId,
    businessDate: marker.businessDate,
    nothingWasted: true,
    nothingWastedBy: marker.by,
    nothingWastedByName: marker.byName,
    nothingWastedAt: marker.at,
    entries: [],
  };
  if (idx === -1) next.push(day);
  else next[idx] = day;
  return { days: next, error: null };
}
