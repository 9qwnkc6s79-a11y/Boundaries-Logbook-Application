/**
 * December 2026 par sheet: both stores, stable ids, fall/dormant par 0, no Sysco.
 * Run: npx --yes tsx scripts/verify-par-sheet-dec2026.ts
 */
import { readFileSync } from 'node:fs';
import { PAR_SHEET } from '../data/parSheetDec2026.ts';
import { SEED_INVENTORY } from '../data/inventoryItems.ts';
import { applyParSheet, PAR_SHEET_DEC_2026_KEY, WALK_GROUPS } from '../utils/parSheetDec2026.ts';
import type { InventoryItem } from '../types.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const NEW_IDS = [
  'inv-12-16-oz-hot-lid-karat-sip',
  'inv-24-oz-iced-cup',
  'inv-callebaut-cb811-dark-callets-hot-cocoa',
  'inv-brown-sugar',
  'inv-beverage-napkins',
  'inv-stir-sticks',
  'inv-drink-stoppers',
  'inv-drip-filters',
  'inv-cold-brew-filters',
  'inv-expo-printer-paper',
  'inv-kitchen-printer-paper',
  'inv-foil-for-tacos',
  'inv-pastry-gloves',
  'inv-salsa-cups',
  'inv-salsa-lids',
  'inv-to-go-plastic-bags',
  'inv-navy-stickers',
  'inv-tamper-proof-tape',
  'inv-grindz-grinder-cleaner',
  'inv-ice-cream-machine-cleaner',
];

assert(PAR_SHEET.length === 161, `sheet has 161 rows, got ${PAR_SHEET.length}`);
assert(new Set(PAR_SHEET.map(row => row.id)).size === 161, 'sheet ids are unique');
assert(PAR_SHEET.every((row, index) => row.sortOrder === index), 'sortOrder follows CSV walk order');
assert(!PAR_SHEET.some(row => /sysco/i.test(row.vendor) || /sysco/i.test(row.name)), 'sheet has no Sysco');
assert(!PAR_SHEET.some(row => /custom/i.test(row.id) || /morrison/i.test(row.name)), 'custom BEK cups are not in this sheet');

for (const id of NEW_IDS) {
  assert(PAR_SHEET.some(row => row.id === id && row.isNew), `missing new id ${id}`);
}

for (const storeId of ['store-prosper', 'store-elm'] as const) {
  const items = SEED_INVENTORY[storeId];
  const active = items.filter(item => item.active);
  assert(active.length === 161, `${storeId} seeds 161 active rows`);
  assert(items.some(item => item.id === 'inv-sparkling-lacroix' && item.active === false), 'La Croix stays inactive');
  assert(active.map(item => item.id).join() === PAR_SHEET.map(row => row.id).join(), `${storeId} keeps sheet id order`);
  for (const item of active) {
    assert(!/sysco/i.test(item.vendor) && !/sysco/i.test(item.name), `${item.id} vendor/name mentions Sysco`);
    assert(WALK_GROUPS.includes(item.locationGroup as typeof WALK_GROUPS[number]), `${item.id} has a walk group`);
  }
  for (const group of WALK_GROUPS) {
    const inGroup = active.filter(item => item.locationGroup === group);
    assert(inGroup.length > 0, `${storeId} is missing ${group}`);
    for (let i = 1; i < inGroup.length; i++) {
      assert((inGroup[i].sortOrder ?? 0) >= (inGroup[i - 1].sortOrder ?? 0), `${group} keeps CSV order`);
    }
  }
  const sweet = active.find(item => item.id === 'inv-dairy-sweetcream');
  const honey = active.find(item => item.id === 'inv-honey');
  const fair = active.find(item => item.id === 'inv-dairy-fairlife');
  assert(sweet?.vendor === 'BEK' && honey?.vendor === 'BEK', 'sweet cream and honey are BEK');
  assert(fair?.vendor === 'Costco', 'Fairlife is Costco');
  const pumpkin = active.find(item => item.id === 'inv-seasonal-pumpkin-spice');
  assert(pumpkin?.par === 0 && pumpkin.reorderPoint === 0 && pumpkin.active, 'FALL pumpkin spice stays visible at par 0');
  assert(pumpkin?.name === 'Pumpkin Spice (1883)' && pumpkin.storageLocation === 'Dry Storage', 'pumpkin spice identity stays');
}

const seeded = applyParSheet(SEED_INVENTORY['store-prosper'], 'store-prosper');
assert(!seeded.changed, 'seed catalog already matches the sheet');

const prosper = SEED_INVENTORY['store-prosper'];
const elm = SEED_INVENTORY['store-elm'];
assert(prosper.find(item => item.id === 'inv-dairy-whole')?.par === 30, 'Prosper whole milk par');
assert(elm.find(item => item.id === 'inv-dairy-whole')?.par === 33, 'Little Elm whole milk par');
assert(prosper.find(item => item.id === 'inv-dairy-sweetcream')?.par === 71, 'Prosper sweet cream par');
assert(elm.find(item => item.id === 'inv-dairy-sweetcream')?.par === 76, 'Little Elm sweet cream par');
assert(prosper.find(item => item.id === 'inv-rose-petals--1792353918082')?.par === 1, 'Prosper rose petals stay active par');
assert(elm.find(item => item.id === 'inv-rose-petals--1792353918082')?.par === 0, 'Little Elm rose petals are dormant par 0');
assert(elm.find(item => item.id === 'inv-rose-petals--1792353918082')?.active === true, 'dormant rose petals stay visible');

const historical: InventoryItem = {
  id: 'inv-old-extra',
  name: 'Old extra',
  category: 'Syrups',
  storageLocation: 'Dry Storage',
  vendor: 'Sysco',
  par: 4,
  active: true,
  sortOrder: 500,
};
const live = SEED_INVENTORY['store-prosper'].map(item => item.id === 'inv-dairy-whole' ? { ...item, par: 1, vendor: 'Sysco' } : item);
const applied = applyParSheet([...live, historical], 'store-prosper');
assert(applied.changed, 'sheet updates a drifted catalog');
assert(applied.items.find(item => item.id === 'inv-dairy-whole')?.par === 30, 'Prosper whole milk par is replaced');
assert(applied.items.find(item => item.id === 'inv-dairy-whole')?.vendor === 'Costco', 'Sysco on a sheet item becomes the sheet vendor');
assert(applied.items.find(item => item.id === 'inv-old-extra')?.id === 'inv-old-extra', 'unknown id is kept');
assert(applied.items.find(item => item.id === 'inv-old-extra')?.vendor === 'Unassigned', 'leftover Sysco vendor is removed');
assert(applied.items.filter(item => item.id === 'inv-dairy-whole').length === 1, 'ids are not duplicated');
const again = applyParSheet(applied.items, 'store-prosper');
assert(!again.changed, 'applying the sheet twice is a no-op');
assert(again.items.map(item => item.id).join() === applied.items.map(item => item.id).join(), 'second apply keeps ids');

const withCost = applyParSheet([{
  ...SEED_INVENTORY['store-elm'][0],
  unitCost: 3.25,
  packSize: 2,
}], 'store-elm');
const kept = withCost.items.find(item => item.id === SEED_INVENTORY['store-elm'][0].id);
assert(kept?.unitCost === 3.25 && kept.packSize === 2, 'unit cost and pack size survive the sheet');

const db = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
const fn = db.slice(db.indexOf('async ensureParSheetDec2026'), db.indexOf('async globalSync'));
assert(fn.includes('PAR_SHEET_DEC_2026_KEY'), 'migration uses the marker');
assert(PAR_SHEET_DEC_2026_KEY === 'parSheetDec2026-v1', 'marker doc id');
assert(fn.indexOf('pushInventoryItems') < fn.indexOf(`remoteSet(PAR_SHEET_DEC_2026_KEY`), 'marker is written after the catalog save');
assert(fn.includes('existing.length === 0'), 'empty read does not get a marker');
assert(!fn.includes('Rafael') && !fn.includes('DOC_KEYS.USERS'), 'par sheet does not touch users');
assert(db.includes('if (!parSheetMarker.done)'), 'April Little Elm copy does not run after the sheet');

const catalogFiles = [
  'data/inventoryItems.ts',
  'data/parSheetDec2026.ts',
  'components/InventoryView.tsx',
  'data/mockData.ts',
  'data/newModules.ts',
  'docs/close-procedure.md',
];
for (const file of catalogFiles) {
  const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  assert(!/sysco/i.test(text), `${file} still mentions Sysco`);
}

console.log('verify-par-sheet-dec2026: OK');
