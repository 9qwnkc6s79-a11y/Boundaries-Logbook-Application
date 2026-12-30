/**
 * Smoke: Thu Dec 31, 2026 drinks — Midnight Shaker and Champagne Problem.
 * Amounts only from the source cards. No invented ice, 12 oz energy row, or per-size espresso split.
 * Run: npx --yes tsx scripts/verify-dec31-drinks.ts
 */
import { readFileSync } from 'node:fs';
import { BOUNDARIES_RECIPES } from '../data/recipes_new.ts';
import { BOUNDARIES_MANUAL, TRAINING_CURRICULUM } from '../data/mockData.ts';
import {
  ACADEMY_DRINKS_HEADING,
  CHAMPAGNE_PROBLEM_ID,
  MANUAL_CHAMPAGNE_HEADING,
  MANUAL_MIDNIGHT_HEADING,
  MIDNIGHT_SHAKER_ID,
  appendDec31DrinksToCurriculum,
  appendDec31DrinksToManual,
  appendDec31Recipes,
} from '../utils/dec31Drinks.ts';
import type { ManualSection, Recipe, TrainingModule } from '../types.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

function recipeText(r: Recipe): string {
  return [
    r.title,
    r.notes || '',
    ...(r.steps || []),
    ...(r.ingredients || []).map(i => `${i.quantity} ${i.name}`),
    ...(r.gridColumns || []),
    ...(r.gridRows || []).flatMap(row => [row.label, ...row.values]),
  ].join('\n');
}

const shaker = BOUNDARIES_RECIPES.find(r => r.id === MIDNIGHT_SHAKER_ID);
assert(shaker, 'missing Midnight Shaker recipe');
assert(shaker.title === 'Midnight Shaker', 'Midnight Shaker title');
assert(shaker.type === 'GRID', 'Midnight Shaker uses a size grid');
assert(shaker.gridRows?.length === 2, 'Midnight Shaker has 16/20 only');
const s16 = shaker.gridRows?.find(row => row.label === '16oz');
const s20 = shaker.gridRows?.find(row => row.label === '20oz');
assert(s16?.values.join('|') === '3 oz|0.5 oz|20 g|Fill to 11 oz line|Cinnamon', '16 oz Midnight Shaker uses the shared espresso, brown sugar and white chocolate amounts');
assert(s20?.values.join('|') === '3 oz|0.5 oz|20 g|Fill to 14 oz line|Cinnamon', '20 oz Midnight Shaker uses the same espresso, brown sugar and white chocolate; only the milk line changes');
const shakerText = recipeText(shaker);
assert(/\$6\.93/.test(shaker.notes || '') && /\$7\.45/.test(shaker.notes || ''), 'Midnight Shaker prices');
assert(/Iced only/.test(shaker.notes || ''), 'Midnight Shaker is iced only');
assert(/Only the milk line changes/.test(shaker.notes || ''), 'Midnight Shaker notes say only the milk line changes');
assert(!/12\s*oz/i.test(shakerText), 'Midnight Shaker must not invent a 12 oz size');
assert(!/\bice\b/i.test(shakerText), 'do not invent an ice amount for Midnight Shaker');

const champagne = BOUNDARIES_RECIPES.find(r => r.id === CHAMPAGNE_PROBLEM_ID);
assert(champagne, 'missing Champagne Problem recipe');
assert(champagne.title === 'Champagne Problem', 'final name is Champagne Problem');
assert(champagne.type === 'GRID', 'Champagne Problem uses a size grid');
assert(champagne.gridRows?.length === 3, 'Champagne Problem has 16/20/24 only');
assert(!champagne.gridRows?.some(row => /12\s*oz/i.test(row.label)), 'Champagne Problem must not invent a 12 oz row');
const c16 = champagne.gridRows?.find(row => row.label === '16oz');
const c20 = champagne.gridRows?.find(row => row.label === '20oz');
const c24 = champagne.gridRows?.find(row => row.label === '24oz');
assert(c16?.values.join('|') === '0.75 oz|0.75 oz|Fill to 11 oz line', '16 oz Champagne Problem pours');
assert(c20?.values.join('|') === '1 oz|1 oz|Fill to 14 oz line', '20 oz Champagne Problem pours');
assert(c24?.values.join('|') === '1 oz|1 oz|Fill to 16 oz line', '24 oz Champagne Problem pours');
assert(/\$4\.50/.test(champagne.notes || '') && /\$5\.00/.test(champagne.notes || '') && /\$5\.75/.test(champagne.notes || ''), 'Champagne Problem prices');
assert(!/Peach Champagne Energy/i.test(recipeText(champagne)), 'recipe card uses the final name');

const flavors = BOUNDARIES_RECIPES.find(r => r.id === 'r-energy-flavors');
assert(flavors?.gridRows?.some(row => row.label === 'Champagne Problem'), 'energy flavors list Champagne Problem');
assert(!flavors?.gridRows?.some(row => /Peach Champagne Energy/i.test(row.label)), 'energy flavors drop the old name');

const caramelApple = BOUNDARIES_RECIPES.find(r => r.id === 'r-fall-caramel-apple-energy')!;
assert(caramelApple.gridRows?.length === 3, 'Caramel Apple Energy card stays 16/20/24');

const menu = TRAINING_CURRICULUM.find(m => m.id === 'm-menu-knowledge')?.lessons.find(l => l.id === 'l-menu-reference');
assert(menu?.content?.includes('Midnight Shaker'), 'Academy menu lists Midnight Shaker');
assert(menu?.content?.includes('Champagne Problem'), 'Academy menu lists Champagne Problem');
assert(menu?.content?.includes(ACADEMY_DRINKS_HEADING), 'Academy menu has the Dec 31 drinks block');
assert(!/Peach Champagne Energy/i.test(menu?.content || ''), 'Academy menu does not keep the old name');

const coffeeBar = BOUNDARIES_MANUAL.find(s => s.id === 's-5');
const notCoffee = BOUNDARIES_MANUAL.find(s => s.id === 's-7');
assert(coffeeBar?.content.includes(MANUAL_MIDNIGHT_HEADING), 'Ops Manual §5 has Midnight Shaker');
assert(notCoffee?.content.includes(MANUAL_CHAMPAGNE_HEADING), 'Ops Manual §7 has Champagne Problem');
assert(coffeeBar?.content.includes('| 16 oz | 3 oz | 0.5 oz | 20 g |') && coffeeBar.content.includes('| 20 oz | 3 oz | 0.5 oz | 20 g |'), 'manual Midnight Shaker uses the same espresso, brown sugar and white chocolate in both sizes');
assert(coffeeBar?.content.includes('Fill to 11 oz line') && coffeeBar.content.includes('Fill to 14 oz line'), 'manual Midnight Shaker milk lines');
assert(notCoffee?.content.includes('0.75 oz') && notCoffee.content.includes('Fill to 16 oz line'), 'manual Champagne Problem keeps source pours');

const liveRecipes: Recipe[] = [
  { id: 'r-latte-build', title: 'Standard Latte Build', category: 'Lattes', type: 'STANDARD', notes: 'manager edit' },
  { id: 'r-energy-flavors', title: 'Energy Drink Menu Flavors', category: 'Energy Drinks', type: 'GRID', gridRows: [{ label: 'The Drift', values: ['Strawberry, Pineapple', 'Two-way'] }] },
  { id: 'r-old-peach', title: 'Peach Champagne Energy', category: 'Seasonal', type: 'STANDARD', notes: 'Peach Champagne Energy special' },
];
const merged = appendDec31Recipes(liveRecipes, BOUNDARIES_RECIPES);
assert(merged.mutated, 'live book missing the new cards should mutate');
assert(merged.recipes.find(r => r.id === 'r-latte-build')?.notes === 'manager edit', 'existing card edits stay');
assert(merged.recipes.some(r => r.id === MIDNIGHT_SHAKER_ID), 'append Midnight Shaker');
assert(merged.recipes.some(r => r.id === CHAMPAGNE_PROBLEM_ID), 'append Champagne Problem');
assert(merged.recipes.find(r => r.id === 'r-old-peach')?.title === 'Champagne Problem', 'rename old live card title');
assert(merged.recipes.find(r => r.id === 'r-energy-flavors')?.gridRows?.some(row => row.label === 'Champagne Problem'), 'append flavor row');
assert(merged.recipes.find(r => r.id === 'r-energy-flavors')?.gridRows?.some(row => row.label === 'The Drift'), 'keep existing flavor rows');
const mergedAgain = appendDec31Recipes(merged.recipes, BOUNDARIES_RECIPES);
assert(!mergedAgain.mutated, 'recipe rematch is idempotent');

const liveManual: ManualSection[] = [
  { id: 's-5', number: 5, title: 'Coffee Bar', content: 'LIVE coffee bar edit' },
  { id: 's-7', number: 7, title: 'Not Coffee Bar', content: 'LIVE not-coffee edit with Peach Champagne Energy' },
  { id: 's-11', number: 11, title: 'Expo', content: 'live expo edit' },
];
const patchedManual = appendDec31DrinksToManual(liveManual);
assert(patchedManual.mutated, 'manual rematch appends');
assert(patchedManual.next[0].content.startsWith('LIVE coffee bar edit'), 'keeps live §5 text');
assert(patchedManual.next[1].content.startsWith('LIVE not-coffee edit'), 'keeps live §7 text');
assert(patchedManual.next[1].content.includes('Champagne Problem'), 'renames old Champagne name in §7');
assert(!/Peach Champagne Energy/i.test(patchedManual.next[1].content), 'old name gone from §7');
assert(patchedManual.next[2].content === 'live expo edit', 'other manual sections untouched');
const patchedManualAgain = appendDec31DrinksToManual(patchedManual.next);
assert(!patchedManualAgain.mutated, 'manual rematch is idempotent');

const liveAcademy: TrainingModule[] = [{
  id: 'm-menu-knowledge',
  title: 'Module 14: Menu Knowledge',
  description: 'Menu',
  category: 'ONBOARDING',
  lessons: [{
    id: 'l-menu-reference',
    moduleId: 'm-menu-knowledge',
    title: 'Complete Menu Reference',
    type: 'CONTENT',
    content: 'LIVE MENU\nPeach Champagne Energy',
  }],
}];
const patchedAcademy = appendDec31DrinksToCurriculum(liveAcademy);
assert(patchedAcademy.mutated, 'academy rematch appends');
assert(patchedAcademy.modules[0].lessons[0].content?.startsWith('LIVE MENU'), 'keeps live Academy text');
assert(patchedAcademy.modules[0].lessons[0].content?.includes('Midnight Shaker'), 'Academy rematch adds Midnight Shaker');
assert(patchedAcademy.modules[0].lessons[0].content?.includes('Champagne Problem'), 'Academy rematch adds Champagne Problem');
assert(!/Peach Champagne Energy/i.test(patchedAcademy.modules[0].lessons[0].content || ''), 'Academy rematch drops the old name');
const patchedAcademyAgain = appendDec31DrinksToCurriculum(patchedAcademy.modules);
assert(!patchedAcademyAgain.mutated, 'academy rematch is idempotent');

const dbSrc = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
assert(/const CONTENT_DEFAULTS_VERSION = 8;/.test(dbSrc), 'do not bump CONTENT_DEFAULTS_VERSION');
assert(dbSrc.includes('appendDec31Recipes'), 'sync appends the new recipe cards');
assert(dbSrc.includes('appendDec31DrinksToManual'), 'sync appends the drinks to the live manual');
assert(dbSrc.includes('appendDec31DrinksToCurriculum'), 'sync appends the drinks to Academy');

console.log('verify-dec31-drinks: ok');
