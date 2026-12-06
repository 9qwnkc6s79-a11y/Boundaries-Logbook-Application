/**
 * Sunday count: blank is not zero, order-to-par rounds to the pack.
 * Run: npx --yes tsx scripts/verify-weekly-count.ts
 */
import { SEED_INVENTORY } from '../data/inventoryItems.ts';
import {
  countDueLabel,
  countsFromDraft,
  FIRST_SUNDAY_COUNT,
  isSundayYmd,
  missingCountIds,
  parseExplicitCount,
} from '../utils/inventoryCountDraft.ts';
import { isAtOrUnderReorder, orderToPar, vendorOrderRollup } from '../utils/orderToPar.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

assert(parseExplicitCount('') === null, 'blank is not a count');
assert(parseExplicitCount('   ') === null, 'whitespace is not a count');
assert(parseExplicitCount('—') === null, 'dash placeholder is not a count');
assert(parseExplicitCount('0') === 0, 'typed zero is a count');
assert(parseExplicitCount('0.0') === 0, 'typed 0.0 is zero');
assert(parseExplicitCount('1.5') === 1.5, 'decimals are allowed');
assert(parseExplicitCount('-1') === null, 'negative is not a count');
assert(parseExplicitCount('abc') === null, 'text is not a count');

const ids = ['a', 'b'];
assert(missingCountIds(ids, { a: '0' }).join() === 'b', 'missing item is the blank one, not the zero');
assert(missingCountIds(ids, { a: '1', b: '0' }).length === 0, 'explicit zeros complete the sheet');
const parsed = countsFromDraft({ a: '0', b: '', c: '2' });
assert(parsed && parsed.a === 0 && parsed.c === 2 && !('b' in parsed), 'draft omits blanks and keeps zeros');
assert(countsFromDraft({ a: 'nope' }) === null, 'junk draft does not become zero');

assert(FIRST_SUNDAY_COUNT === '2026-12-13', 'first count is Dec 13 2026');
assert(isSundayYmd('2026-12-13') && !isSundayYmd('2026-12-14'), 'Dec 13 2026 is a Sunday');
assert(countDueLabel('2026-12-06').includes('Dec 13'), 'before the first count the banner names Dec 13');
assert(countDueLabel('2026-12-13').toLowerCase().includes('sunday'), 'Sunday banner says the count is due');
assert(!countDueLabel('2026-12-06').includes('blank is zero') && countDueLabel('2026-12-13').includes('not zero'), 'banner says blank is not zero');

assert(orderToPar({ par: 6, onHand: 4, reorderPoint: 2, packSize: 1 }) === 2, 'par minus on hand');
assert(orderToPar({ par: 6, onHand: 5.4, reorderPoint: 2, packSize: 1 }) === 1, 'rounds to the pack');
assert(orderToPar({ par: 10, onHand: 2, reorderPoint: 1, packSize: 6 }) === 6, '8 count units round to one pack of 6');
assert(orderToPar({ par: 4, onHand: 4, reorderPoint: 4, packSize: 1 }) === 1, 'at reorder point orders one pack when math is zero');
assert(orderToPar({ par: 4, onHand: 4, reorderPoint: 2, packSize: 1 }) === 0, 'at par and above reorder orders nothing');
assert(orderToPar({ par: 0, onHand: 3, reorderPoint: 0, catalogStatus: 'FALL - use up, do not reorder' }) === 0, 'fall items are never reordered');
assert(orderToPar({ par: 0, onHand: 1, reorderPoint: 0, catalogStatus: 'DORMANT - par 0 (use up)' }) === 0, 'dormant items are never reordered');
assert(orderToPar({ par: 5, onHand: null, reorderPoint: 1 }) === null, 'no count means no order number');

assert(isAtOrUnderReorder({ onHand: 5, reorderPoint: 5, par: 8, catalogStatus: 'Active' }), 'on the reorder point flags');
assert(!isAtOrUnderReorder({ onHand: 6, reorderPoint: 5, par: 8, catalogStatus: 'Active' }), 'above reorder does not flag');
assert(!isAtOrUnderReorder({ onHand: 0, reorderPoint: 0, par: 0, catalogStatus: 'DORMANT - par 0 (use up)' }), 'use-up items are not reorder flags');
assert(!isAtOrUnderReorder({ onHand: null, reorderPoint: 1, par: 4 }), 'blank on hand is not a reorder flag');

const rollup = vendorOrderRollup([
  { vendor: 'BEK', orderQty: 4 },
  { vendor: 'BEK', orderQty: 2 },
  { vendor: 'TSB', orderQty: 0 },
  { vendor: 'Costco', orderQty: 1 },
  { vendor: 'Onyx', orderQty: null },
]);
assert(rollup.length === 2 && rollup[0].vendor === 'BEK' && rollup[0].units === 6 && rollup[0].lines === 2, 'vendor rollup sums packs');
assert(rollup[1].vendor === 'Costco' && rollup[1].units === 1, 'zero and blank lines stay out of the rollup');

const prosperMilk = SEED_INVENTORY['store-prosper'].find(item => item.id === 'inv-dairy-whole');
assert(orderToPar({
  par: prosperMilk!.par,
  onHand: 10,
  reorderPoint: prosperMilk!.reorderPoint,
  catalogStatus: prosperMilk!.catalogStatus,
}) === 20, 'Prosper whole milk example uses the loaded par');

console.log('verify-weekly-count: OK');
