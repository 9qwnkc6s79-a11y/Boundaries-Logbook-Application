/**
 * Turn a Toast ordersBulk payload into lane checks the matcher can see.
 * Customer, tab, server, and payment fields are never copied.
 * The match clock is the check createdDate, not the order openedDate.
 */

import { itemsHaveFood, type LaneCheck } from './driveThruMatch.js';

const LANE_RE = /^lane\s*[12]$/i;
const BLOCKED_RE = /tap\s*mango|tapmango|door\s*dash|doordash|uber\s*eats|ubereats|\buber\b|grubhub|postmates/i;

export function diningNamesFromPayload(body: unknown): Map<string, string> | null {
  const list = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { diningOptions?: unknown }).diningOptions)
      ? (body as { diningOptions: unknown[] }).diningOptions
      : null;
  if (!list) return null;
  const names = new Map<string, string>();
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as { guid?: unknown; name?: unknown };
    if (typeof row.guid !== 'string' || typeof row.name !== 'string') continue;
    const name = row.name.trim();
    if (row.guid && name) names.set(row.guid, name);
  }
  return names;
}

export function diningOptionName(order: unknown, names: Map<string, string>): string {
  if (!order || typeof order !== 'object') return '';
  const dining = (order as { diningOption?: unknown }).diningOption;
  if (typeof dining === 'string') return (names.get(dining) || '').trim();
  if (!dining || typeof dining !== 'object') return '';
  const record = dining as { guid?: unknown; name?: unknown };
  if (typeof record.name === 'string' && record.name.trim()) return record.name.trim();
  if (typeof record.guid === 'string') return (names.get(record.guid) || '').trim();
  return '';
}

function flaggedOff(entity: unknown): boolean {
  if (!entity || typeof entity !== 'object') return true;
  const row = entity as {
    voided?: unknown;
    deleted?: unknown;
    voidDate?: unknown;
    deletedDate?: unknown;
  };
  if (row.voided === true || row.deleted === true) return true;
  if (typeof row.voidDate === 'string' && row.voidDate.trim()) return true;
  if (typeof row.deletedDate === 'string' && row.deletedDate.trim()) return true;
  return false;
}

function inStore(order: unknown): boolean {
  if (!order || typeof order !== 'object') return false;
  const source = (order as { source?: unknown }).source;
  return typeof source === 'string' && source.trim().toLowerCase() === 'in store';
}

function blockedChannel(order: unknown, diningName: string): boolean {
  if (BLOCKED_RE.test(diningName)) return true;
  if (!order || typeof order !== 'object') return false;
  const client = (order as { createdByClientName?: unknown }).createdByClientName;
  return typeof client === 'string' && BLOCKED_RE.test(client);
}

function checkTotal(check: unknown): number | null {
  if (!check || typeof check !== 'object') return null;
  const row = check as { totalAmount?: unknown; amount?: unknown };
  const raw = row.totalAmount ?? row.amount;
  const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100) / 100;
}

function selectionName(selection: unknown): string {
  if (!selection || typeof selection !== 'object') return '';
  const row = selection as { displayName?: unknown; item?: { name?: unknown } };
  const name = typeof row.displayName === 'string' && row.displayName.trim()
    ? row.displayName
    : row.item && typeof row.item.name === 'string'
      ? row.item.name
      : '';
  return name.replace(/\s+/g, ' ').trim().slice(0, 80);
}

function lineItems(check: unknown): { name: string; qty: number }[] {
  if (!check || typeof check !== 'object') return [];
  const selections = (check as { selections?: unknown }).selections;
  if (!Array.isArray(selections)) return [];
  const lines: { name: string; qty: number }[] = [];
  for (const selection of selections) {
    if (!selection || typeof selection !== 'object') continue;
    const row = selection as { voided?: unknown; deleted?: unknown; selectionType?: unknown; quantity?: unknown };
    if (row.voided === true || row.deleted === true) continue;
    const type = typeof row.selectionType === 'string' ? row.selectionType.toUpperCase() : '';
    if (type === 'MODIFIER' || type === 'SPECIAL_REQUEST') continue;
    const name = selectionName(selection);
    if (!name) continue;
    const qty = typeof row.quantity === 'number' && Number.isFinite(row.quantity) && row.quantity > 0 ? row.quantity : 1;
    lines.push({ name, qty });
  }
  return lines;
}

function formatQty(qty: number): string {
  if (Number.isInteger(qty)) return String(qty);
  return String(Math.round(qty * 10) / 10);
}

function checkCreatedAt(check: unknown): string | null {
  if (!check || typeof check !== 'object') return null;
  const created = (check as { createdDate?: unknown }).createdDate;
  if (typeof created !== 'string' || !created.trim()) return null;
  const ms = Date.parse(created);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function checkNumberOf(check: unknown): string {
  if (!check || typeof check !== 'object') return '';
  const number = (check as { displayNumber?: unknown }).displayNumber;
  if (typeof number === 'number' && Number.isFinite(number)) return String(number);
  if (typeof number === 'string') return number.trim().slice(0, 20);
  return '';
}

function checkId(check: unknown, createdAt: string, checkNumber: string): string {
  if (check && typeof check === 'object') {
    const guid = (check as { guid?: unknown }).guid;
    if (typeof guid === 'string' && guid.trim()) return guid.trim();
  }
  return `${checkNumber}:${createdAt}`;
}

/**
 * Eligible checks only: Lane 1 or Lane 2, in store, total > 0, not voided
 * or deleted. TapMango, DoorDash, Uber Eats, and other delivery names are out.
 */
export function laneChecksFromOrders(orders: unknown[], diningNames: Map<string, string>): LaneCheck[] {
  const checks: LaneCheck[] = [];
  const seen = new Set<string>();
  for (const order of orders) {
    if (flaggedOff(order) || !inStore(order)) continue;
    const diningName = diningOptionName(order, diningNames);
    if (!LANE_RE.test(diningName) || blockedChannel(order, diningName)) continue;
    const orderChecks = order && typeof order === 'object' ? (order as { checks?: unknown }).checks : null;
    if (!Array.isArray(orderChecks)) continue;
    for (const check of orderChecks) {
      if (flaggedOff(check)) continue;
      const total = checkTotal(check);
      if (total === null || total <= 0) continue;
      const createdAt = checkCreatedAt(check);
      if (!createdAt) continue;
      const lines = lineItems(check);
      const items = lines.map(line => `${formatQty(line.qty)}x ${line.name}`).join(', ');
      const itemCount = Math.round(lines.reduce((sum, line) => sum + line.qty, 0));
      const checkNumber = checkNumberOf(check);
      const id = checkId(check, createdAt, checkNumber);
      if (seen.has(id)) continue;
      seen.add(id);
      checks.push({
        id,
        checkNumber,
        createdAt,
        total,
        itemCount,
        items,
        hasFood: itemsHaveFood(items),
      });
    }
  }
  return checks;
}
