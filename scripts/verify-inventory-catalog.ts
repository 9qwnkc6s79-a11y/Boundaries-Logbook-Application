/**
 * Product categories, syrup split, removals, freezer, sweet cream case size.
 * Run: npx --yes tsx scripts/verify-inventory-catalog.ts
 */
import { readFileSync } from 'node:fs';
import { PAR_SHEET } from '../data/parSheetDec2026.ts';
import { SEED_INVENTORY } from '../data/inventoryItems.ts';
import type { InventoryItem } from '../types.ts';
import {
  CATEGORY_BY_ID,
  EXCESS_SYRUP_CANDIDATES,
  INVENTORY_CATALOG_KEY,
  PRODUCT_CATEGORIES,
  REMOVED_LABELS,
  SWEET_CREAM_CASE_CARTONS,
  SWEET_CREAM_ID,
  SYRUP_CLASSIFICATION,
  applyInventoryCatalog,
  countHistoryLabel,
  countSectionsFor,
  removalLabel,
} from '../utils/inventoryCatalog.ts';
import { locationGroupFor } from '../utils/parSheetDec2026.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const sheetIds = PAR_SHEET.map(row => row.id);
assert(sheetIds.length === 152, `sheet length ${sheetIds.length}`);
assert(new Set(sheetIds).size === sheetIds.length, 'sheet ids unique');
assert(CATEGORY_BY_ID.size === sheetIds.length, 'every sheet id has one category');
for (const row of PAR_SHEET) {
  assert(CATEGORY_BY_ID.get(row.id) === row.category, `${row.id} category drifted`);
  assert((PRODUCT_CATEGORIES as readonly string[]).includes(row.category), `${row.id} category ${row.category}`);
  assert(row.locationGroup !== 'Freezer' as string, `${row.id} still in the freezer`);
  const line = SYRUP_CLASSIFICATION.find(entry => entry.id === row.id);
  if (row.category === 'Syrups') {
    assert(line && row.syrupLine === line.line, `${row.id} syrup line`);
  } else {
    assert(!line && !row.syrupLine, `${row.id} is not a syrup`);
  }
}
for (const id of Object.keys(REMOVED_LABELS)) {
  assert(!sheetIds.includes(id), `${id} still on the sheet`);
}
for (const candidate of EXCESS_SYRUP_CANDIDATES) {
  assert(sheetIds.includes(candidate.id), `excess candidate missing ${candidate.id}`);
  assert(!REMOVED_LABELS[candidate.id], `excess candidate was removed ${candidate.id}`);
}

const purees = PAR_SHEET.filter(row => row.category === 'Smoothie Purees');
assert(purees.length === 5 && purees.every(row => row.locationGroup === 'Walk-in/fridge'), 'purees are in the fridge');

const sweet = PAR_SHEET.find(row => row.id === SWEET_CREAM_ID);
assert(sweet?.unit === 'cartons' && sweet.packSize === SWEET_CREAM_CASE_CARTONS, 'sweet cream case size');
assert(sweet?.prosper.par === 71 && sweet.elm.par === 76, 'sweet cream pars stay in cartons');
assert(sweet?.prosper.reorderPoint === 43 && sweet.elm.reorderPoint === 46, 'sweet cream reorder points stay');

assert(PAR_SHEET.find(row => row.id === 'inv-cup-carriers')?.category === 'To-Go & Paper', 'cup carriers stay with to-go supplies');
assert(PAR_SHEET.find(row => row.id === 'inv-salsa-lids')?.category === 'Cups & Lids', 'salsa lids stay with cups and lids');
assert(PAR_SHEET.find(row => row.id === 'inv-coffee-monarch')?.category === 'Coffee', 'coffee is its own category');
assert(PAR_SHEET.find(row => row.id === 'inv-cold-brew-filters')?.category === 'Prep Supplies', 'filters are prep supplies');
assert(PAR_SHEET.find(row => row.id === 'inv-syrup-vanilla')?.syrupLine === 'mainline', 'vanilla is mainline');
assert(PAR_SHEET.find(row => row.id === 'inv-syrup-orange')?.syrupLine === 'seasonal', '1883 orange stays, as occasional');

const mainline = SYRUP_CLASSIFICATION.filter(row => row.line === 'mainline').map(row => row.id);
assert(mainline.join() === ['inv-syrup-vanilla', 'inv-syrup-strawberry', 'inv-syrup-maple', 'inv-syrup-lavender'].join(), 'mainline set');

function loose(id: string, name: string, extra: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id,
    name,
    category: 'Syrups',
    storageLocation: 'Dry Storage',
    vendor: 'TSB',
    par: 1,
    active: true,
    ...extra,
  };
}

assert(removalLabel(loose('x', 'Texas Delight Gallon Syrup')) === 'Texas Delight gallon syrup', 'texas delight loose name');
assert(removalLabel(loose('x', 'White Chocolate Sweet Cream')) === 'White chocolate sweet cream', 'white chocolate sweet cream loose name');
assert(removalLabel(loose('x', 'Cream Base Powder')) === 'Cream base powder', 'cream base loose name');
assert(removalLabel(loose('x', 'Lotus Gold')) === 'Lotus', 'lotus loose name');
assert(removalLabel(loose('x', 'Orange (Torani)')) === 'Torani orange', 'torani orange loose name');
assert(removalLabel(loose('x', 'Bathroom Cleaner')) === 'Bathroom cleaner', 'bathroom cleaner loose name');
assert(removalLabel(loose('x', 'Bug Killer Spray')) === 'Bug killer spray', 'bug killer loose name');
assert(removalLabel(loose('x', 'Salsa Cups')) === 'Salsa cups', 'salsa cups loose name');
assert(removalLabel(loose('inv-syrup-orange', 'Orange (1883)', { brand: '1883' })) === null, 'keep 1883 orange');
assert(removalLabel(loose('inv-seasonal-shortbread-torani', 'Shortbread (Torani)', { brand: 'Torani' })) === null, 'keep torani shortbread');
assert(removalLabel(loose('inv-salsa-lids', 'Salsa lids')) === null, 'keep salsa lids');
assert(removalLabel(loose('inv-sauce-whitechoc', 'White chocolate (Hollander)')) === null, 'keep hollander white chocolate');
assert(removalLabel(loose(SWEET_CREAM_ID, "Rich's sweet cream (cold foam topping)")) === null, 'keep rich sweet cream');
assert(removalLabel(loose('inv-blood-orange--1792354778263', 'Blood orange syrup')) === null, 'keep blood orange');

const legacy: InventoryItem[] = [
  loose('inv-puree-coconut', 'Coconut Puree', { category: 'Smoothie Purees', locationGroup: 'Freezer', storageLocation: 'Freezer', par: 5 }),
  loose('inv-dairy-2pct', '2% milk', { category: 'Dairy', par: 7 }),
  loose('inv-dairy-white-choc-sweetcream', 'White chocolate sweet cream (made in store)', { category: 'Dairy', par: 1 }),
  loose('inv-house-txd', 'Texas Delight syrup (gallon, house)', { category: 'House Syrup', par: 3 }),
  loose('custom-lotus', 'Lotus Lemonade', { category: 'Lotus', par: 4 }),
  loose(SWEET_CREAM_ID, "Rich's sweet cream (cold foam topping)", { category: 'Dairy', unit: 'boxes', par: 71, reorderPoint: 43 }),
  loose('inv-syrup-vanilla', 'Vanilla (1883)', { category: 'Syrups', par: 7 }),
  loose('inv-sparkling-lacroix', 'La Croix', { category: 'Sparkling Water', active: false, par: 0 }),
];
const applied = applyInventoryCatalog(legacy);
assert(applied.changed, 'legacy catalog changes');
const puree = applied.items.find(item => item.id === 'inv-puree-coconut');
assert(puree?.locationGroup === 'Walk-in/fridge' && puree.storageLocation === 'Walk-In Cooler' && puree.active, 'puree moved to the fridge and stays countable');
assert(applied.freezerMoved.map(item => item.id).join() === 'inv-puree-coconut', 'freezer move is reported');
assert(applied.items.find(item => item.id === 'inv-dairy-2pct')?.category === 'Dairy & Milk', 'dairy category');
for (const id of ['inv-dairy-white-choc-sweetcream', 'inv-house-txd', 'custom-lotus']) {
  const item = applied.items.find(entry => entry.id === id);
  assert(item && item.active === false, `${id} stays on the catalog but inactive`);
}
const sweetLive = applied.items.find(item => item.id === SWEET_CREAM_ID);
assert(sweetLive?.unit === 'cartons' && sweetLive.packSize === 6 && sweetLive.par === 71 && sweetLive.reorderPoint === 43, 'sweet cream unit fixed, par kept');
assert(applied.items.find(item => item.id === 'inv-syrup-vanilla')?.syrupLine === 'mainline', 'vanilla line');
assert(applied.items.find(item => item.id === 'inv-sparkling-lacroix')?.active === false, 'la croix stays inactive');
const again = applyInventoryCatalog(applied.items);
assert(!again.changed, 'second pass is a no-op');

for (const storeId of ['store-prosper', 'store-elm'] as const) {
  const seed = SEED_INVENTORY[storeId];
  const pass = applyInventoryCatalog(seed);
  assert(!pass.changed, `${storeId} seed already matches the catalog revision`);
  const sections = countSectionsFor(seed);
  assert(!sections.some(section => /freezer/i.test(section.title)), 'count has no freezer section');
  const main = sections.find(section => section.key === 'Syrups:mainline');
  const seasonal = sections.find(section => section.key === 'Syrups:seasonal');
  assert(main && seasonal && sections.indexOf(main) < sections.indexOf(seasonal), 'mainline section is before seasonal');
  assert(main.items.map(item => item.id).sort().join() === [...mainline].sort().join(), `${storeId} mainline section`);
  assert(seasonal.items.length === SYRUP_CLASSIFICATION.length - mainline.length, 'seasonal section is the rest');
  assert(sections.find(section => section.title === 'To-Go & Paper')?.items.some(item => item.id === 'inv-cup-carriers'), 'carriers count with to-go');
  assert(sections.find(section => section.title === 'Coffee')?.items.every(item => item.category === 'Coffee'), 'coffee section');
  assert(!sections.find(section => section.title === 'Coffee')?.items.some(item => /filter/i.test(item.name)), 'filters are not in coffee');
  const prosperSweet = seed.find(item => item.id === SWEET_CREAM_ID);
  assert(prosperSweet?.packSize === 6 && prosperSweet.unit === 'cartons', 'seed sweet cream');
  assert(prosperSweet?.par === (storeId === 'store-prosper' ? 71 : 76), 'seed sweet cream par');
}

assert(countHistoryLabel([], 'inv-salsa-cups').name === 'Salsa cups', 'missing salsa cups still has a name');
assert(countHistoryLabel([{ id: 'inv-house-txd', name: 'Texas Delight syrup (gallon, house)', category: 'House Syrup', storageLocation: 'Walk-In Cooler', vendor: 'Daniel', par: 3, active: false }], 'inv-house-txd').name === 'Texas Delight syrup (gallon, house)', 'inactive row still names the count');
assert(countHistoryLabel([], 'inv-unknown').name === 'inv-unknown', 'unknown count key still renders');
assert(locationGroupFor({ locationGroup: 'Freezer', storageLocation: 'Freezer' }) === 'Walk-in/fridge', 'freezer storage reads as the fridge');

const db = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
assert(db.includes('await this.ensureInventoryCatalog()'), 'full sync runs the catalog revision');
assert(db.indexOf('await this.ensureParSheetDec2026()') < db.indexOf('await this.ensureInventoryCatalog()'), 'catalog revision runs after the par sheet');
const fn = db.slice(db.indexOf('async ensureInventoryCatalog'), db.indexOf('async globalSync'));
assert(fn.includes('INVENTORY_CATALOG_KEY'), 'migration uses the marker');
assert(INVENTORY_CATALOG_KEY === 'inventoryCatalog-dec2026-v1', 'marker doc id');
assert(fn.indexOf('pushInventoryItems') < fn.indexOf('remoteSet(INVENTORY_CATALOG_KEY'), 'marker is written after the catalog save');
assert(fn.includes('existing.length === 0'), 'empty read does not get a marker');

const waste = readFileSync(new URL('../components/WasteLogPanel.tsx', import.meta.url), 'utf8');
assert(waste.includes('{entry.itemName}'), 'saved waste lines render the stored name');
assert(waste.includes('item.active !== false'), 'removed rows are not offered for new waste');

console.log('verify-inventory-catalog: OK');
