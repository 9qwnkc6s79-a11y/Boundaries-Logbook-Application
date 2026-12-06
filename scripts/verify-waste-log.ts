/**
 * Nightly waste log: reasons, one line per item+reason, nothing-wasted, close gate.
 * Food leftover rows are a different document and are not rewritten here.
 * Run: npx --yes tsx scripts/verify-waste-log.ts
 */
import { readFileSync } from 'node:fs';
import {
  dayIsFiled,
  entryError,
  markNothingWasted,
  nightlyWasteBlocksSubmit,
  upsertWasteEntry,
  wasteCostFor,
  WasteLogEntry,
  WASTE_REASONS,
} from '../utils/wasteLog.ts';
import { closingWasteBlocksSubmit } from '../utils/closingWasteComplete.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const labels = WASTE_REASONS.map(reason => reason.label).join(' | ');
assert(labels.includes('Expired / past hold time'), 'expired reason');
assert(labels.includes('Spilled or dropped'), 'spilled reason');
assert(labels.includes('Remake, wrong order'), 'remake wrong order');
assert(labels.includes('Remake, quality'), 'remake quality');
assert(labels.includes('Overproduction'), 'overproduction');
assert(labels.includes('Staff meal'), 'staff meal');
assert(labels.includes('Equipment or temp failure'), 'equipment');
assert(labels.includes('Damaged on delivery'), 'damaged');
assert(labels.includes('Training'), 'training');
assert(WASTE_REASONS.some(reason => reason.id === 'other'), 'other reason');

function line(partial: Partial<WasteLogEntry>): WasteLogEntry {
  return {
    id: '',
    storeId: 'store-elm',
    businessDate: '2026-12-13',
    shift: 'close',
    itemId: 'inv-dairy-whole',
    itemName: 'Whole milk',
    qty: 1,
    unit: 'gallons',
    reason: 'spilled',
    loggedBy: 'u1',
    loggedByName: 'Closer',
    loggedAt: '2026-12-13T22:00:00.000Z',
    ...partial,
  };
}

assert(entryError(line({ reason: 'other', note: '' })) !== null, 'other requires a note');
assert(entryError(line({ reason: 'other', note: '  ' })) !== null, 'blank note is not a note');
assert(entryError(line({ reason: 'other', note: 'guest changed their mind' })) === null, 'other with a note is valid');
assert(entryError(line({ reason: 'spilled', note: undefined })) === null, 'spilled does not need a note');
assert(entryError(line({ qty: 0 })) !== null, 'zero qty is not a waste line');
assert(entryError(line({ qty: 0.25 })) === null, 'decimal qty is allowed');
assert(wasteCostFor(0.5, 4.5) === 2.25, 'waste dollars use unit cost');
assert(wasteCostFor(1, undefined) === undefined, 'missing unit cost means no waste dollars');

let days = upsertWasteEntry([], line({ qty: 1 })).days;
days = upsertWasteEntry(days, line({ qty: 2, loggedAt: '2026-12-13T22:05:00.000Z' })).days;
const today = days.find(day => day.businessDate === '2026-12-13')!;
assert(today.entries.length === 1 && today.entries[0].qty === 2, 'same item and reason stay one line');
assert(today.nothingWasted === false, 'a real line clears nothing-wasted');
const second = upsertWasteEntry(days, line({ itemId: 'inv-honey', itemName: 'Honey', reason: 'expired', qty: 1 }));
assert(second.days[0].entries.length === 2, 'a different reason is a second line');

const blocked = markNothingWasted(second.days, { storeId: 'store-elm', businessDate: '2026-12-13', by: 'u1', at: '2026-12-13T22:10:00.000Z' });
assert(blocked.error !== null && blocked.days === second.days, 'nothing wasted refuses a night that already has lines');
const clean = markNothingWasted([], { storeId: 'store-elm', businessDate: '2026-12-14', by: 'u1', byName: 'Closer', at: '2026-12-14T22:10:00.000Z' });
assert(clean.error === null && dayIsFiled(clean.days[0]), 'nothing wasted files an empty night');
assert(!dayIsFiled(undefined), 'a missing night is not filed');
assert(dayIsFiled(today), 'a night with valid lines is filed');

assert(nightlyWasteBlocksSubmit(null) === true, 'loading waste log blocks close');
assert(nightlyWasteBlocksSubmit({ ready: false, filed: false }) === true, 'not ready blocks close');
assert(nightlyWasteBlocksSubmit({ ready: true, filed: false }) === true, 'empty log blocks close');
assert(nightlyWasteBlocksSubmit({ ready: true, filed: true }) === false, 'filed log does not block close');
assert(closingWasteBlocksSubmit({ ready: true, rowCount: 0, incomplete: [] }) === false, 'food leftover gate still allows an empty bakery list');

const db = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
assert(db.includes("WASTE_ENTRIES: 'wasteEntries'"), 'waste log doc key');
assert(db.includes('wasteEntries-${storeId}') || db.includes('wasteEntriesKey'), 'waste log is per store');
assert(db.includes('upsertWasteLogEntry') && db.includes('markNothingWasted'), 'save and nothing-wasted writers exist');
const food = db.slice(db.indexOf('async upsertFoodClosingWaste'), db.indexOf('private enqueueWasteWrite'));
assert(!food.includes('wasteEntries'), 'food leftover writer does not write the new waste log');
const ops = readFileSync(new URL('../components/OpsView.tsx', import.meta.url), 'utf8');
assert(ops.includes('nightlyWasteBlocksSubmit') && ops.includes('closingWasteBlocksSubmit'), 'close checks both gates');
assert(ops.includes('Nothing wasted today'), 'close tells the closer about the nothing-wasted tap');

console.log('verify-waste-log: OK');
