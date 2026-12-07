import type { InventoryItem } from '../types';

/**
 * Product categories for the count list and the par list.
 * Sections follow what the product is. Storage (fridge, dry, back) stays
 * on the item for the edit form and is not a count section.
 * Syrups are one category, with mainline before seasonal/occasional.
 */
export const PRODUCT_CATEGORIES = [
  'Dairy & Milk',
  'Food',
  'Smoothie Purees',
  'Concentrates',
  'Coffee',
  'Tea',
  'Syrups',
  'Sauces & Toppings',
  'Ingredients & Powders',
  'Energy Drinks',
  'Cups & Lids',
  'To-Go & Paper',
  'Prep Supplies',
  'Bar Supplies',
  'Cleaning & Chemicals',
] as const;

export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];
export type SyrupLine = 'mainline' | 'seasonal';

/** Firestore marker. Set only after both stores accept this revision. */
export const INVENTORY_CATALOG_KEY = 'inventoryCatalog-dec2026-v1';

export const SWEET_CREAM_ID = 'inv-dairy-sweetcream';
/** Daniel's best guess, December 2026. Not confirmed. */
export const SWEET_CREAM_CASE_CARTONS = 6;

export interface SyrupClass {
  id: string;
  line: SyrupLine;
  reason: string;
}

/**
 * Mainline = heavy everyday use (high par and/or a live signature batch).
 * Seasonal & occasional = winter/fall items, par 0–1, or a long overstock
 * that shows the bottle is not moving. Nothing in the second group is deleted.
 */
export const SYRUP_CLASSIFICATION: readonly SyrupClass[] = [
  { id: 'inv-syrup-vanilla', line: 'mainline', reason: 'Par 7 at Prosper and 6 at Little Elm, the highest syrup par. Plain matcha is 1 oz vanilla, and vanilla is in the cinnamon-roll kids drink and the Golden Cream mix.' },
  { id: 'inv-syrup-strawberry', line: 'mainline', reason: 'Par 2 at both stores, above the par-1 tail. Standing drinks: Strawberry Dream, Strawberry Storm, Pink Paradise, The Drift, and Sunset.' },
  { id: 'inv-syrup-maple', line: 'mainline', reason: 'Little Elm par 3 (reorder 2). Harvest Moon is batched with 64 oz maple, and Banana Baby uses maple. Active, with no overstock note.' },
  { id: 'inv-syrup-lavender', line: 'mainline', reason: 'Lavender Sunrise is currently batching (64 oz lavender per gallon). Also in Strawberry Storm, Blue Haze, and Lavender Breeze. Par is 1, kept with mainline because of that live batch; the Prosper overstock note is only 10 weeks.' },
  { id: 'inv-seasonal-brown-butter-toffee', line: 'seasonal', reason: 'Filed as a seasonal syrup. Par 2 at Prosper and 3 at Little Elm, so it is stocked for the season, not as a year-round mainline. No recipe card names it.' },
  { id: 'inv-seasonal-cranberry', line: 'seasonal', reason: 'Seasonal syrup, par 1 at both stores. No recipe or flavor-card reference.' },
  { id: 'inv-syrup-cupcake', line: 'seasonal', reason: 'Par 2, but Prosper was 11 weeks overstock on Dec 3. Not on the flavor card and not in a recipe.' },
  { id: 'inv-seasonal-gingerbread-1883', line: 'seasonal', reason: 'Winter 1883 syrup. Par 3 at Prosper and 4 at Little Elm because it is in season, not because it is year-round mainline.' },
  { id: 'inv-seasonal-peanutbutter', line: 'seasonal', reason: 'Fall use-up. Par is forced to 0. Do not reorder.' },
  { id: 'inv-seasonal-peppermint', line: 'seasonal', reason: 'Winter 1883 syrup. Par 3 at both stores because it is in season, not because it is year-round mainline.' },
  { id: 'inv-seasonal-pumpkin-spice', line: 'seasonal', reason: 'Fall use-up (1883). Par is forced to 0. Maple pumpkin latte and the pumpkin-spice sweet cream topping still name it.' },
  { id: 'inv-seasonal-pumpkin-spice-zero', line: 'seasonal', reason: 'Fall use-up. Sugar-free stand-in for pumpkin spice (1883). Par is forced to 0.' },
  { id: 'inv-seasonal-shortbread-torani', line: 'seasonal', reason: 'Seasonal Torani syrup, par 1. Kept as-is. No recipe card, and no substitute was added.' },
  { id: 'inv-sauce-sf-dark-chocolate', line: 'seasonal', reason: '1883 sugar-free dark chocolate is on the flavor card as Dark Choc (SF), but Prosper was 32 weeks overstock on Dec 3 and it had been filed with seasonal syrups. Not mainline.' },
  { id: 'inv-syrup-almond', line: 'seasonal', reason: 'Standing flavor, par 1 at both stores, no overstock note. Small par, so occasional rather than mainline.' },
  { id: 'inv-syrup-banana', line: 'seasonal', reason: 'Used in Banana Baby (with maple and vanilla). Par 1 at both stores, so occasional.' },
  { id: 'inv-syrup-blackberry', line: 'seasonal', reason: 'Par 1. Prosper was 62 weeks overstock on Dec 3. Not moving.' },
  { id: 'inv-blood-orange--1792354778263', line: 'seasonal', reason: 'Dormant, par 0. No menu reference. Separate from Orange (1883), which stays.' },
  { id: 'inv-syrup-bluerasp', line: 'seasonal', reason: 'On the energy menu (Electric B, Blue Haze, Boundaries Lagoon). Par 1, with an 11-week Prosper overstock note. Occasional, not excess.' },
  { id: 'inv-syrup-blueberry', line: 'seasonal', reason: 'Par 1. Prosper was 46 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-butterpecan', line: 'seasonal', reason: 'Hill Country is written as currently batching 64 oz butter pecan, but Prosper was 54 weeks overstock on Dec 3. The shelf is not moving like a mainline syrup.' },
  { id: 'inv-caramel-apple-butter--1792354578625', line: 'seasonal', reason: 'Dormant, par 0. The fall Caramel Apple Energy build uses caramel sauce plus a green-apple syrup this list does not carry.' },
  { id: 'inv-syrup-cardamom', line: 'seasonal', reason: 'On the flavor card, par 1, but Prosper was 123 weeks overstock on Dec 3. Listed and not moving.' },
  { id: 'inv-syrup-cherry', line: 'seasonal', reason: 'On the menu (Mystic Cherry, Cherry Limeade). Par 1, with an 18-week Prosper overstock note. Occasional.' },
  { id: 'inv-cinnamon-syrup--1792353579048', line: 'seasonal', reason: 'Dormant, par 0. Texas Delight is batched from 1883 cinnamon, but this separate cinnamon-syrup row is not on the flavor card.' },
  { id: 'inv-syrup-coconut', line: 'seasonal', reason: 'On several drinks (Blue Coconut, Piña Colada, Mystic Cherry, Lavender Breeze, Boundaries Lagoon) but par is 1 at both stores and there is no overstock note. Small par, so occasional. Daniel can move it to mainline.' },
  { id: 'inv-syrup-hazelnut', line: 'seasonal', reason: 'Sweet Trio batches hazelnut but is not a menu drink. Par 1, 16 weeks overstock at Prosper on Dec 3.' },
  { id: 'inv-irish-cream--1792354737886', line: 'seasonal', reason: 'Dormant, par 0. No menu reference.' },
  { id: 'inv-syrup-kiwi', line: 'seasonal', reason: 'In Dreamwave. Par 1. Prosper was 54 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-lime', line: 'seasonal', reason: 'On the menu (Electric B, Golden Wave, Cherry Limeade, Boundaries Lagoon). Par 1, no overstock note. Occasional because the par is small.' },
  { id: 'inv-syrup-macadamia', line: 'seasonal', reason: 'Par 1 at both stores, Active, no overstock note and no recipe card. Occasional.' },
  { id: 'inv-syrup-mango', line: 'seasonal', reason: 'In Sunset. Par 1. Prosper was 108 weeks overstock on Dec 3.' },
  { id: 'inv-maple-spice--1792354822178', line: 'seasonal', reason: 'Dormant, par 0. Separate from Maple (1883), which stays on mainline.' },
  { id: 'inv-syrup-orange', line: 'seasonal', reason: 'Orange (1883) stays. Par 1. On Golden Wave and the citrus oolong note. Torani orange is the row that was removed. Occasional because the par is small.' },
  { id: 'inv-syrup-passionfruit', line: 'seasonal', reason: 'In Dreamwave. Par 1. Prosper was 108 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-peach', line: 'seasonal', reason: 'On the flavor card. Par 1, no overstock note. The peach smoothie uses puree, not this syrup. Occasional.' },
  { id: 'inv-syrup-pineapple', line: 'seasonal', reason: 'On the menu (The Drift, Sunset, Piña Colada). Par 1. Prosper was 36 weeks overstock on Dec 3.' },
  { id: 'inv-pistachio-syrup--1792355768339', line: 'seasonal', reason: 'Dormant, par 0. No menu reference.' },
  { id: 'inv-syrup-pomegranate', line: 'seasonal', reason: 'In Blue Haze. Par 1. Prosper was 62 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-raspberry', line: 'seasonal', reason: 'On the flavor card. Par 1. Prosper was 46 weeks overstock on Dec 3.' },
  { id: 'inv-rose-syrup--1792355705610', line: 'seasonal', reason: 'Dormant, par 0. No menu reference. Rose petals are a separate topping and stay.' },
  { id: 'inv-syrup-saltcaramel', line: 'seasonal', reason: 'On the flavor card and the nitro salted-caramel build. Salted Sweetheart is not currently batching, par is 1, and Prosper was 63 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-speculoos', line: 'seasonal', reason: 'Cookie Butter nitro uses it. Par 1. Prosper was 38 weeks overstock on Dec 3.' },
  { id: 'inv-syrup-sf-chocolate', line: 'seasonal', reason: 'Second sugar-free chocolate bottle (Monin), beside the 1883 one. Par 1. Prosper was 108 weeks overstock on Dec 3.' },
  { id: 'inv-tiramisu-1792354872692', line: 'seasonal', reason: 'Dormant, par 0. No menu reference.' },
  { id: 'inv-toasted-marshmallow--1792354692434', line: 'seasonal', reason: 'Par 2, but Prosper was 64 weeks overstock on Dec 3. The par is not evidence of heavy use. No recipe card.' },
  { id: 'inv-syrup-watermelon', line: 'seasonal', reason: 'Par 1 at both stores, Active, no overstock note and no recipe card. Occasional.' },
  { id: 'inv-syrup-zero-caramel', line: 'seasonal', reason: 'Sugar-free caramel on the flavor card (Caramel SF). Par 1, no overstock note. Occasional. Hollander caramel sauce is a separate product.' },
  { id: 'inv-syrup-zero-vanilla', line: 'seasonal', reason: 'Sugar-free vanilla on the flavor card (Vanilla SF). Par 1, no overstock note. Occasional beside mainline Vanilla (1883).' },
];

const SYRUP_BY_ID = new Map(SYRUP_CLASSIFICATION.map(row => [row.id, row]));

/** Ids Daniel asked to take off the count. Live rows are matched loosely as well. */
export const REMOVED_LABELS: Record<string, string> = {
  'inv-house-txd': 'Texas Delight syrup (gallon, house)',
  'inv-dairy-white-choc-sweetcream': 'White chocolate sweet cream (made in store)',
  'inv-frappe-powder': 'Cream base powder (Dr. Smoothie)',
  'inv-lotus-gold': 'Lotus Gold concentrate',
  'inv-lotus-lemonade': 'Lotus Lemonade concentrate',
  'inv-seasonal-orange-torani': 'Orange (Torani, winter sub)',
  'inv-bathroom-cleaner--1792356388616': 'Bathroom cleaner',
  'inv-bug-killer-spray--1792356812597': 'Bug killer spray (no Prize Pest)',
  'inv-salsa-cups': 'Salsa cups',
};

/**
 * Still on the count. Daniel decides. Not deleted.
 * Zero pars, long Dec 3 overstock, a second bottle of the same flavor, or no menu reference.
 */
export const EXCESS_SYRUP_CANDIDATES: readonly { id: string; reason: string }[] = [
  { id: 'inv-blood-orange--1792354778263', reason: 'Dormant par 0. Not on the menu. Orange (1883) is the orange syrup that stays.' },
  { id: 'inv-caramel-apple-butter--1792354578625', reason: 'Dormant par 0. Not the caramel sauce the fall energy drink uses.' },
  { id: 'inv-cinnamon-syrup--1792353579048', reason: 'Dormant par 0. Separate from the 1883 cinnamon used inside batched Texas Delight.' },
  { id: 'inv-irish-cream--1792354737886', reason: 'Dormant par 0. No menu reference.' },
  { id: 'inv-maple-spice--1792354822178', reason: 'Dormant par 0. Maple (1883) is the maple syrup on mainline.' },
  { id: 'inv-pistachio-syrup--1792355768339', reason: 'Dormant par 0. No menu reference.' },
  { id: 'inv-rose-syrup--1792355705610', reason: 'Dormant par 0. No menu reference.' },
  { id: 'inv-tiramisu-1792354872692', reason: 'Dormant par 0. No menu reference.' },
  { id: 'inv-seasonal-peanutbutter', reason: 'Fall use-up, par 0. No current menu card.' },
  { id: 'inv-seasonal-pumpkin-spice', reason: 'Fall use-up, par 0. Still named on the fall latte until that menu is retired.' },
  { id: 'inv-seasonal-pumpkin-spice-zero', reason: 'Fall use-up, par 0. Sugar-free twin of pumpkin spice (1883).' },
  { id: 'inv-syrup-blackberry', reason: '62 weeks on hand at Prosper on Dec 3. Par 1.' },
  { id: 'inv-syrup-blueberry', reason: '46 weeks on hand at Prosper on Dec 3. Par 1.' },
  { id: 'inv-syrup-butterpecan', reason: '54 weeks on hand at Prosper on Dec 3, even though Hill Country is written as currently batching it. Needs Daniel’s call.' },
  { id: 'inv-syrup-cardamom', reason: '123 weeks on hand at Prosper on Dec 3. On the flavor card and not moving.' },
  { id: 'inv-syrup-kiwi', reason: '54 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-mango', reason: '108 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-passionfruit', reason: '108 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-pineapple', reason: '36 weeks on hand at Prosper on Dec 3. Still named on The Drift, Sunset, and Piña Colada.' },
  { id: 'inv-syrup-pomegranate', reason: '62 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-raspberry', reason: '46 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-saltcaramel', reason: '63 weeks on hand at Prosper on Dec 3. Salted Sweetheart is not currently batching.' },
  { id: 'inv-syrup-speculoos', reason: '38 weeks on hand at Prosper on Dec 3.' },
  { id: 'inv-syrup-sf-chocolate', reason: '108 weeks on hand at Prosper on Dec 3. Duplicate sugar-free chocolate next to the 1883 bottle.' },
  { id: 'inv-sauce-sf-dark-chocolate', reason: '32 weeks on hand at Prosper on Dec 3. The other sugar-free chocolate bottle.' },
  { id: 'inv-toasted-marshmallow--1792354692434', reason: '64 weeks on hand at Prosper on Dec 3. Par 2 is not turning over. No recipe card.' },
  { id: 'inv-syrup-cupcake', reason: '11 weeks on hand at Prosper on Dec 3. Not on the flavor card or in a recipe.' },
  { id: 'inv-seasonal-cranberry', reason: 'Seasonal par 1. No recipe or flavor-card reference.' },
  { id: 'inv-seasonal-shortbread-torani', reason: 'Seasonal par 1. No recipe card. Torani shortbread stays until Daniel says otherwise.' },
  { id: 'inv-seasonal-brown-butter-toffee', reason: 'No recipe or flavor-card reference. Par is 2/3 and status is Active, so it may be an unlisted seasonal rather than dead stock.' },
  { id: 'inv-syrup-hazelnut', reason: '16 weeks on hand at Prosper on Dec 3. Sweet Trio is batched and is not a menu drink.' },
];

const CATEGORY_IDS: Record<ProductCategory, readonly string[]> = {
  'Dairy & Milk': [
    'inv-dairy-2pct',
    'inv-dairy-halfhalf',
    'inv-dairy-heavy',
    'inv-dairy-fairlife',
    'inv-dairy-whole',
    'inv-dairy-sweetcream',
    'inv-altmilk-almond',
    'inv-altmilk-coconut',
    'inv-altmilk-oat',
  ],
  Food: [
    'inv-potato-egg-cheese-taco',
    'inv-sausage-egg-cheese-taco',
    'inv-wagyu-barbacoa-egg-cheese-taco',
  ],
  'Smoothie Purees': [
    'inv-puree-coconut',
    'inv-puree-mango',
    'inv-puree-peach',
    'inv-puree-pineapple',
    'inv-puree-strawberry',
  ],
  Concentrates: ['inv-chai-concentrate'],
  Coffee: [
    'inv-coffee-coldbrew',
    'inv-coffee-decaf',
    'inv-coffee-monarch',
    'inv-coffee-southern',
  ],
  Tea: [
    'inv-tea-citrus-oolong',
    'inv-tea-earl-grey',
    'inv-tea-gesundheit',
    'inv-tea-honey-peach',
    'inv-tea-hot-black',
    'inv-tea-hot-green',
    'inv-tea-iced-black',
    'inv-tea-iced-green',
    'inv-tea-lav-chamomile',
    'inv-tea-lav-coconut',
    'inv-tea-unicorn',
    'inv-tea-pomberry',
    'inv-tea-rasp-hibiscus',
    'inv-tea-matcha',
  ],
  Syrups: SYRUP_CLASSIFICATION.map(row => row.id),
  'Sauces & Toppings': [
    'inv-sauce-caramel',
    'inv-sauce-chocolate',
    'inv-sauce-pumpkin-pie',
    'inv-sauce-whitechoc',
    'inv-seasonal-cinnamon-sugar',
    'inv-seasonal-candy-cane',
    'inv-seasonal-holiday-sprinkles',
    'inv-seasonal-coconut-shavings',
    'inv-lucky-charms-marshmallows--1792353873954',
    'inv-rose-petals--1792353918082',
    'inv-dot-sprinkles--1792353957275',
  ],
  'Ingredients & Powders': [
    'inv-callebaut-cb811-dark-callets-hot-cocoa',
    'inv-honey',
    'inv-brown-sugar',
    'inv-cinnamon-powder--1792355464277',
    'inv-cocoa-powder--1792355487932',
  ],
  'Energy Drinks': ['inv-energy-redbull', 'inv-energy-redbull-sf'],
  'Cups & Lids': [
    'inv-cup-12oz-hot',
    'inv-cup-12oz-iced',
    'inv-cup-16oz-hot',
    'inv-cup-16oz-iced',
    'inv-cup-20oz-iced',
    'inv-24-oz-iced-cup',
    'inv-cup-8oz-hot',
    'inv-12-16-oz-hot-lid-karat-sip',
    'inv-lid-8oz-hot',
    'inv-lid-98mm-sip',
    'inv-lid-98mm-straw',
    'inv-lid-98mm-nitro',
    'inv-straws--1792355535191',
    'inv-drink-stoppers',
    'inv-salsa-lids',
  ],
  'To-Go & Paper': [
    'inv-cup-carriers',
    'inv-96-oz-containers--coffee-travelers---1792354980334',
    'inv-to-go-box--almond-croissants-or-big-food-orders---1792353776297',
    'inv-door-dash-bags--1792355078783',
    'inv-pastry-bags--1792353703066',
    'inv-to-go-plastic-bags',
    'inv-ziplock-bags--1792355830687',
    'inv-beverage-napkins',
    'inv-tamper-proof-tape',
    'inv-navy-stickers',
    'inv-expo-printer-paper',
    'inv-kitchen-printer-paper',
  ],
  'Prep Supplies': [
    'inv-cold-brew-filters',
    'inv-drip-filters',
    'inv-pastry-gloves',
    'inv-foil-for-tacos',
  ],
  'Bar Supplies': [
    'inv-sugar-in-the-raw--1792355304589',
    'inv-splenda--1792355357173',
    'inv-stevia--1792355276733',
    'inv-white-sugar--packets---1792355260258',
    'inv-stir-sticks',
  ],
  'Cleaning & Chemicals': [
    'inv-cafiza-powder--1792356739496',
    'inv-can-liners--small-trash-bin-bags---1792357096360',
    'inv-sponges--1792356555031',
    'inv-fascial-tissues--1792356485566',
    'inv-grindz-grinder-cleaner',
    'inv-ice-cream-machine-cleaner',
    'inv-industrial-surface-degreaser--1792356964226',
    'inv-oven-cleaner--1792356868435',
    'inv-rinza--1792357229283',
    'inv-stainless-steel-spray--1792356613501',
    'inv-toilet-bowl-cleaner--1792356326654',
    'inv-33-gallon--1792357132839',
    'inv-60-gal-bags--1792357037662',
  ],
};

const FRIDGE_IDS = new Set([
  'inv-puree-coconut',
  'inv-puree-mango',
  'inv-puree-peach',
  'inv-puree-pineapple',
  'inv-puree-strawberry',
]);

export const CATEGORY_BY_ID: ReadonlyMap<string, ProductCategory> = new Map(
  (Object.entries(CATEGORY_IDS) as [ProductCategory, readonly string[]][]).flatMap(([category, ids]) =>
    ids.map(id => [id, category] as const),
  ),
);

export function syrupLineFor(id: string): SyrupLine | undefined {
  return SYRUP_BY_ID.get(id)?.line;
}

export function categoryForId(id: string): ProductCategory | undefined {
  return CATEGORY_BY_ID.get(id);
}

/** Purees leave the freezer. Every other mapped id keeps its storage group. */
export function fridgeInsteadOfFreezer(id: string): boolean {
  return FRIDGE_IDS.has(id);
}

function normalizeName(value: string | undefined): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Loose name match for the rows Daniel named. Returns the report label. */
export function removalLabel(item: Pick<InventoryItem, 'id' | 'name' | 'category' | 'brand'>): string | null {
  if (REMOVED_LABELS[item.id]) {
    if (item.id === 'inv-house-txd') return 'Texas Delight gallon syrup';
    if (item.id === 'inv-dairy-white-choc-sweetcream') return 'White chocolate sweet cream';
    if (item.id === 'inv-frappe-powder') return 'Cream base powder';
    if (item.id === 'inv-lotus-gold' || item.id === 'inv-lotus-lemonade') return 'Lotus';
    if (item.id === 'inv-seasonal-orange-torani') return 'Torani orange';
    if (item.id.startsWith('inv-bathroom-cleaner')) return 'Bathroom cleaner';
    if (item.id.startsWith('inv-bug-killer')) return 'Bug killer spray';
    if (item.id === 'inv-salsa-cups') return 'Salsa cups';
  }
  const name = normalizeName(item.name);
  if (name.includes('texas delight') && (name.includes('gallon') || name.includes('syrup'))) return 'Texas Delight gallon syrup';
  if (name.includes('white chocolate sweet cream')) return 'White chocolate sweet cream';
  if (name.includes('cream base') || (name.includes('frappe') && name.includes('powder'))) return 'Cream base powder';
  if (item.category === 'Lotus' || name === 'lotus' || name.startsWith('lotus ')) return 'Lotus';
  const torani = name.includes('torani') || item.brand === 'Torani';
  if (torani && name.includes('orange') && !name.includes('blood')) return 'Torani orange';
  if (name.includes('bathroom cleaner')) return 'Bathroom cleaner';
  if (name.includes('bug killer')) return 'Bug killer spray';
  if (name.includes('salsa cup') && !name.includes('lid')) return 'Salsa cups';
  return null;
}

function isFreezer(item: InventoryItem): boolean {
  return item.locationGroup === 'Freezer' || item.storageLocation === 'Freezer';
}

/** Old category strings on rows the sheet does not know. Known ids use CATEGORY_BY_ID. */
function legacyCategory(item: InventoryItem): { category: string; syrupLine?: SyrupLine } | null {
  switch (item.category) {
    case 'Seasonal Syrups':
    case 'House Syrup':
      return { category: 'Syrups', syrupLine: 'seasonal' };
    case 'Dairy':
    case 'Alt Milk':
      return { category: 'Dairy & Milk' };
    case 'Sauces':
    case 'Seasonal Toppings':
      return { category: 'Sauces & Toppings' };
    case 'Concentrate':
      return { category: 'Concentrates' };
    case 'Honey':
    case 'Frappe Powder':
    case 'Ingredients':
      return { category: 'Ingredients & Powders' };
    case 'Cups':
    case 'Lids':
      return { category: 'Cups & Lids' };
    case 'Cleaning':
      return { category: 'Cleaning & Chemicals' };
    default:
      return null;
  }
}

export interface CatalogApplyResult {
  items: InventoryItem[];
  changed: boolean;
  removed: { id: string; name: string; label: string }[];
  freezerMoved: { id: string; name: string }[];
}

/**
 * One pass over a store catalog.
 * Removed rows stay in the array with active:false so a saved count can still
 * show their name. They drop off the count, the order list, par editing, and
 * the waste picker. Freezer rows move to the fridge. Categories and syrup
 * lines follow the product map. Sweet cream is counted in cartons and ordered
 * by a case of SWEET_CREAM_CASE_CARTONS. Pars are not rewritten.
 */
export function applyInventoryCatalog(items: InventoryItem[]): CatalogApplyResult {
  const removed: CatalogApplyResult['removed'] = [];
  const freezerMoved: CatalogApplyResult['freezerMoved'] = [];
  let changed = false;
  const next = items.map(item => {
    let row: InventoryItem = item;
    const touch = (patch: InventoryItem) => {
      row = patch;
      changed = true;
    };

    if (isFreezer(row)) {
      touch({ ...row, locationGroup: 'Walk-in/fridge', storageLocation: 'Walk-In Cooler' });
      freezerMoved.push({ id: item.id, name: item.name });
    }

    const label = removalLabel(row);
    if (label) {
      if (row.active !== false) touch({ ...row, active: false });
      removed.push({ id: item.id, name: item.name, label });
      return row;
    }

    const category = categoryForId(row.id);
    const syrupLine = syrupLineFor(row.id);
    if (category) {
      if (row.category !== category) touch({ ...row, category });
      if (syrupLine) {
        if (row.syrupLine !== syrupLine) touch({ ...row, syrupLine });
      } else if (row.syrupLine) {
        const { syrupLine: _drop, ...rest } = row;
        touch(rest);
      }
    } else {
      const legacy = legacyCategory(row);
      if (legacy && row.category !== legacy.category) {
        touch({ ...row, category: legacy.category, ...(legacy.syrupLine ? { syrupLine: legacy.syrupLine } : {}) });
      }
    }

    if (row.id === SWEET_CREAM_ID) {
      if (row.unit !== 'cartons' || row.packSize !== SWEET_CREAM_CASE_CARTONS) {
        touch({ ...row, unit: 'cartons', packSize: SWEET_CREAM_CASE_CARTONS });
      }
    }

    return row;
  });

  return { items: changed ? next : items, changed, removed, freezerMoved };
}

export function countHistoryLabel(items: InventoryItem[], itemId: string): { name: string; par: number } {
  const item = items.find(entry => entry.id === itemId);
  if (item) return { name: item.name, par: item.par ?? 0 };
  if (REMOVED_LABELS[itemId]) return { name: REMOVED_LABELS[itemId], par: 0 };
  return { name: itemId, par: 0 };
}

export interface CountSection {
  key: string;
  title: string;
  items: InventoryItem[];
}

export interface ParBlock {
  key: string;
  label?: string;
  items: InventoryItem[];
}

export interface ParGroup {
  category: string;
  total: number;
  blocks: ParBlock[];
}

function bySort(a: InventoryItem, b: InventoryItem): number {
  return (a.sortOrder ?? 999) - (b.sortOrder ?? 999) || a.name.localeCompare(b.name);
}

function syrupBlocks(items: InventoryItem[]): ParBlock[] {
  const mainline = items.filter(item => item.syrupLine === 'mainline').sort(bySort);
  const seasonal = items.filter(item => item.syrupLine !== 'mainline').sort(bySort);
  const blocks: ParBlock[] = [];
  if (mainline.length) blocks.push({ key: 'mainline', label: 'Mainline', items: mainline });
  if (seasonal.length) blocks.push({ key: 'seasonal', label: 'Seasonal & occasional', items: seasonal });
  return blocks;
}

export function parCategoryGroups(items: InventoryItem[]): ParGroup[] {
  const active = items.filter(item => item.active);
  const groups: ParGroup[] = [];
  const claimed = new Set<string>();
  for (const category of PRODUCT_CATEGORIES) {
    const rows = active.filter(item => item.category === category);
    if (!rows.length) continue;
    claimed.add(category);
    const blocks = category === 'Syrups'
      ? syrupBlocks(rows)
      : [{ key: 'all', items: rows.sort(bySort) }];
    groups.push({ category, total: rows.length, blocks });
  }
  const extras = new Map<string, InventoryItem[]>();
  for (const item of active) {
    if (claimed.has(item.category)) continue;
    const list = extras.get(item.category) || [];
    list.push(item);
    extras.set(item.category, list);
  }
  for (const category of [...extras.keys()].sort()) {
    const rows = extras.get(category)!.sort(bySort);
    groups.push({ category, total: rows.length, blocks: [{ key: 'all', items: rows }] });
  }
  return groups;
}

export function countSectionsFor(items: InventoryItem[]): CountSection[] {
  const sections: CountSection[] = [];
  for (const group of parCategoryGroups(items)) {
    if (group.category === 'Syrups') {
      for (const block of group.blocks) {
        const title = block.key === 'mainline' ? 'Syrups — Mainline' : 'Syrups — Seasonal & occasional';
        sections.push({ key: `Syrups:${block.key}`, title, items: block.items });
      }
      continue;
    }
    sections.push({
      key: group.category,
      title: group.category,
      items: group.blocks.flatMap(block => block.items),
    });
  }
  return sections;
}
