import type { InventoryItem } from '../types';
import {
  PAR_SHEET,
  type ParSheetRow,
  type ParSheetSide,
  type WalkGroup,
} from '../data/parSheetDec2026';

/** Firestore marker. Set only after both stores accept the sheet. */
export const PAR_SHEET_DEC_2026_KEY = 'parSheetDec2026-v1';

export const WALK_GROUPS: WalkGroup[] = [
  'Walk-in/fridge',
  'Dry storage',
  'Back stock',
  'Bar/front',
  'Cleaning',
];

/** Legacy storageLocation strings the rest of the app already stores. */
export const STORAGE_FOR_GROUP: Record<WalkGroup, string> = {
  'Walk-in/fridge': 'Walk-In Cooler',
  'Dry storage': 'Dry Storage',
  'Back stock': 'Back Stock',
  'Bar/front': 'Bar/Counter',
  'Cleaning': 'Cleaning',
};

const GROUP_FOR_STORAGE: Record<string, WalkGroup> = {
  'Walk-In Cooler': 'Walk-in/fridge',
  'Freezer': 'Walk-in/fridge',
  'Dry Storage': 'Dry storage',
  'Back Stock': 'Back stock',
  'Bar/Counter': 'Bar/front',
  'Cleaning': 'Cleaning',
};

export function isUseUpStatus(status: string | undefined | null): boolean {
  if (!status) return false;
  return /\bFALL\b|\bDORMANT\b/i.test(status);
}

export function locationGroupFor(item: Pick<InventoryItem, 'locationGroup' | 'storageLocation'>): WalkGroup {
  if (item.locationGroup === 'Freezer' || item.storageLocation === 'Freezer') return 'Walk-in/fridge';
  if (item.locationGroup && (WALK_GROUPS as string[]).includes(item.locationGroup)) {
    return item.locationGroup as WalkGroup;
  }
  return GROUP_FOR_STORAGE[item.storageLocation] || 'Dry storage';
}

/** Sysco is not a vendor. Named fixes from the Dec 2026 sheet; anything else is unassigned. */
export function canonicalVendor(vendor: string | undefined, itemId?: string): string {
  const raw = (vendor || '').trim();
  if (!/sysco/i.test(raw)) return raw;
  if (itemId === 'inv-dairy-sweetcream' || itemId === 'inv-honey') return 'BEK';
  if (itemId === 'inv-dairy-fairlife') return 'Costco';
  return 'Unassigned';
}

export function sideForStore(row: ParSheetRow, storeId: string): ParSheetSide {
  return storeId === 'store-elm' ? row.elm : row.prosper;
}

export function sheetNumbers(side: ParSheetSide): { par: number; reorderPoint: number } {
  if (isUseUpStatus(side.status)) return { par: 0, reorderPoint: 0 };
  return { par: side.par, reorderPoint: side.reorderPoint };
}

function withoutEmpty<T extends object>(value: T): T {
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = entry;
  }
  return out as T;
}

export function itemFromRow(row: ParSheetRow, storeId: string, prev?: InventoryItem): InventoryItem {
  const side = sideForStore(row, storeId);
  const numbers = sheetNumbers(side);
  const brand = prev?.brand || row.brand;
  const next: InventoryItem = {
    ...(prev || {}),
    id: row.id,
    name: row.lockedName || row.name,
    category: prev?.category || row.category,
    storageLocation: STORAGE_FOR_GROUP[row.locationGroup],
    locationGroup: row.locationGroup,
    vendor: canonicalVendor(row.vendor, row.id),
    par: numbers.par,
    reorderPoint: numbers.reorderPoint,
    unit: row.unit,
    catalogStatus: side.status,
    active: true,
    sortOrder: row.sortOrder,
  };
  if (brand) next.brand = brand;
  else delete next.brand;
  if (row.syrupLine) next.syrupLine = row.syrupLine;
  else delete next.syrupLine;
  if (row.packSize != null && prev?.packSize == null) next.packSize = row.packSize;
  return withoutEmpty(next);
}

function sameItem(a: InventoryItem, b: InventoryItem): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    if ((a as unknown as Record<string, unknown>)[key] !== (b as unknown as Record<string, unknown>)[key]) {
      return false;
    }
  }
  return true;
}

export interface ParSheetApplyResult {
  items: InventoryItem[];
  changed: boolean;
  addedIds: string[];
  updatedIds: string[];
}

/**
 * Merge the Dec 2026 sheet onto a store catalog.
 * Existing ids stay. Items the sheet does not list stay (counts still line up).
 * FALL / DORMANT pars become 0. Sysco vendors are removed.
 */
export function applyParSheet(existing: InventoryItem[], storeId: string): ParSheetApplyResult {
  const byId = new Map(existing.map(item => [item.id, item]));
  const next: InventoryItem[] = [];
  const addedIds: string[] = [];
  const updatedIds: string[] = [];
  let changed = false;

  for (const row of PAR_SHEET) {
    const prev = byId.get(row.id);
    const item = itemFromRow(row, storeId, prev);
    if (!prev) {
      addedIds.push(row.id);
      changed = true;
    } else if (!sameItem(prev, item)) {
      updatedIds.push(row.id);
      changed = true;
    }
    next.push(item);
    byId.delete(row.id);
  }

  for (const prev of byId.values()) {
    const vendor = canonicalVendor(prev.vendor, prev.id);
    if (vendor !== prev.vendor) {
      next.push({ ...prev, vendor });
      changed = true;
    } else {
      next.push(prev);
    }
  }

  return { items: next, changed, addedIds, updatedIds };
}

/** Inactive La Croix stays in the seed so a fresh store still has the old id. It is not on the par sheet. */
export const LACROIX_SEED: InventoryItem = {
  id: 'inv-sparkling-lacroix',
  name: 'La Croix',
  brand: 'La Croix',
  category: 'Sparkling Water',
  storageLocation: 'Back Stock',
  locationGroup: 'Back stock',
  vendor: 'InstaCart',
  par: 0,
  reorderPoint: 0,
  unit: 'cases',
  catalogStatus: 'Inactive',
  active: false,
  sortOrder: PAR_SHEET.length,
};

export function buildSeedItems(storeId: string): InventoryItem[] {
  const sheet = PAR_SHEET.map(row => itemFromRow(row, storeId));
  return [...sheet, { ...LACROIX_SEED }];
}
