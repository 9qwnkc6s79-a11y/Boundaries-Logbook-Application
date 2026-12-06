import { InventoryItem } from '../types';
import { buildSeedItems } from '../utils/parSheetDec2026';

/**
 * Store catalogs from the December 2026 par sheet.
 * Prosper pars replace the April values. Little Elm is no longer all zeros.
 * FALL / DORMANT rows are par 0 and stay active so closers can count them down.
 * Ids match the live catalog. La Croix stays inactive and off the count.
 */
export const SEED_INVENTORY: Record<string, InventoryItem[]> = {
  'store-prosper': buildSeedItems('store-prosper'),
  'store-elm': buildSeedItems('store-elm'),
};
