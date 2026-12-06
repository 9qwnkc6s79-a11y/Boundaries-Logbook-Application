import { isUseUpStatus } from './parSheetDec2026';

/**
 * Order = par minus on hand, rounded to the vendor pack.
 * The par CSVs do not include a pack size, so pack size defaults to 1
 * (one count unit). A manager can set packSize on the item later.
 * At or under the reorder point, order at least one pack even when the
 * math rounds to zero. Fall and dormant items are never reordered.
 */
export function orderToPar(input: {
  par: number;
  onHand: number | null;
  reorderPoint?: number | null;
  packSize?: number | null;
  catalogStatus?: string | null;
}): number | null {
  if (input.onHand === null || input.onHand === undefined || !Number.isFinite(input.onHand)) return null;
  if (isUseUpStatus(input.catalogStatus)) return 0;
  const par = Number.isFinite(input.par) ? input.par : 0;
  const reorder = Number.isFinite(input.reorderPoint) ? (input.reorderPoint as number) : 0;
  const pack = input.packSize && input.packSize > 0 ? input.packSize : 1;
  const raw = par - input.onHand;
  let qty = 0;
  if (raw > 0) {
    qty = Math.round(raw / pack) * pack;
  }
  if (qty <= 0 && input.onHand <= reorder && par > 0) qty = pack;
  if (qty < 0) qty = 0;
  return qty;
}

export function isAtOrUnderReorder(input: {
  onHand: number | null;
  reorderPoint?: number | null;
  par?: number | null;
  catalogStatus?: string | null;
}): boolean {
  if (input.onHand === null || input.onHand === undefined || !Number.isFinite(input.onHand)) return false;
  if (isUseUpStatus(input.catalogStatus)) return false;
  if (!(Number(input.par) > 0)) return false;
  const reorder = Number.isFinite(input.reorderPoint) ? (input.reorderPoint as number) : 0;
  return input.onHand <= reorder;
}

export interface VendorOrderRollup {
  vendor: string;
  lines: number;
  units: number;
}

export function vendorOrderRollup(
  lines: { vendor: string; orderQty: number | null }[],
): VendorOrderRollup[] {
  const map = new Map<string, VendorOrderRollup>();
  for (const line of lines) {
    if (line.orderQty === null || line.orderQty <= 0) continue;
    const current = map.get(line.vendor) || { vendor: line.vendor, lines: 0, units: 0 };
    current.lines += 1;
    current.units += line.orderQty;
    map.set(line.vendor, current);
  }
  return Array.from(map.values()).sort((a, b) => b.units - a.units || a.vendor.localeCompare(b.vendor));
}
