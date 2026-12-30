import { ManualSection, Recipe, TrainingModule } from '../types';

/** Previous working name for Champagne Problem. */
export const PEACH_CHAMPAGNE_OLD_NAME = 'Peach Champagne Energy';
export const CHAMPAGNE_PROBLEM_NAME = 'Champagne Problem';
export const MIDNIGHT_SHAKER_NAME = 'Midnight Shaker';

export const MIDNIGHT_SHAKER_ID = 'r-midnight-shaker';
export const CHAMPAGNE_PROBLEM_ID = 'r-champagne-problem';

export const MANUAL_MIDNIGHT_HEADING = '### Midnight Shaker (iced only)';
export const MANUAL_CHAMPAGNE_HEADING = '### Champagne Problem (iced only)';
export const ACADEMY_DRINKS_HEADING = 'NEW DRINKS (Thu Dec 31, 2026)';

export const MANUAL_MIDNIGHT_MD = `${MANUAL_MIDNIGHT_HEADING}
Shaken espresso with brown sugar, cinnamon and white chocolate. Launching Thu Dec 31, 2026. Iced only. Sizes: 16 oz ($6.93), 20 oz ($7.45).

Both sizes use 3 oz espresso, 0.5 oz brown sugar and 20 g white chocolate, shaken. Only the milk line changes.

| Size | Espresso | Brown sugar | White chocolate | Milk | Top |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 16 oz | 3 oz | 0.5 oz | 20 g | Fill to 11 oz line | Cinnamon |
| 20 oz | 3 oz | 0.5 oz | 20 g | Fill to 14 oz line | Cinnamon |

Full card: Recipe Book.`;

export const MANUAL_CHAMPAGNE_MD = `${MANUAL_CHAMPAGNE_HEADING}
White peach and passion fruit energy. Launching Thu Dec 31, 2026. Iced only. Sizes: 16 oz ($4.50), 20 oz ($5.00), 24 oz ($5.75). Not offered in 12 oz.

| Size | Monin White Peach | 1883 Passionfruit | Energy base |
| :--- | :--- | :--- | :--- |
| 16 oz | 0.75 oz | 0.75 oz | Fill to 11 oz line |
| 20 oz | 1 oz | 1 oz | Fill to 14 oz line |
| 24 oz | 1 oz | 1 oz | Fill to 16 oz line |

Full card: Recipe Book.`;

export const ACADEMY_DRINKS_BLOCK = `═══════════════════════════════════════
${ACADEMY_DRINKS_HEADING}
═══════════════════════════════════════
Iced only

• Midnight Shaker - Shaken espresso with brown sugar, cinnamon and white chocolate. 16 oz $6.93, 20 oz $7.45.
  Both sizes: 3 oz espresso, 0.5 oz brown sugar, 20 g white chocolate, shaken. Only the milk line changes: 11 oz line (16 oz cup) or 14 oz line (20 oz cup). Top with cinnamon.
• Champagne Problem - White peach and passion fruit energy. 16 oz $4.50, 20 oz $5.00, 24 oz $5.75. Not offered in 12 oz.
  Build: Monin White Peach and 1883 Passionfruit, each at 0.75 oz (16), 1 oz (20) and 1 oz (24). Add energy base to the 11 / 14 / 16 oz line.`;

const OLD_NAME_RE = /Peach Champagne Energy/gi;

export function renamePeachChampagneText(text: string): string {
  return text.replace(OLD_NAME_RE, CHAMPAGNE_PROBLEM_NAME);
}

function recipeBlob(recipe: Recipe): string {
  return [
    recipe.title,
    recipe.notes || '',
    ...(recipe.steps || []),
    ...(recipe.ingredients || []).flatMap(i => [i.name, i.quantity]),
    ...(recipe.gridColumns || []),
    ...(recipe.gridRows || []).flatMap(row => [row.label, ...row.values]),
  ].join('\n');
}

function hasOldChampagneName(text: string): boolean {
  return /peach champagne energy/i.test(text);
}

function renameRecipe(recipe: Recipe): { recipe: Recipe; mutated: boolean } {
  if (!hasOldChampagneName(recipeBlob(recipe)) && !hasOldChampagneName(recipe.id)) {
    return { recipe, mutated: false };
  }
  const next: Recipe = {
    ...recipe,
    title: renamePeachChampagneText(recipe.title),
    notes: recipe.notes ? renamePeachChampagneText(recipe.notes) : recipe.notes,
    steps: recipe.steps?.map(renamePeachChampagneText),
    ingredients: recipe.ingredients?.map(i => ({
      name: renamePeachChampagneText(i.name),
      quantity: renamePeachChampagneText(i.quantity),
    })),
    gridColumns: recipe.gridColumns?.map(renamePeachChampagneText),
    gridRows: recipe.gridRows?.map(row => ({
      label: renamePeachChampagneText(row.label),
      values: row.values.map(renamePeachChampagneText),
    })),
  };
  return { recipe: next, mutated: true };
}

/** Append seed cards that are missing. Never overwrite an existing card. */
export function appendDec31Recipes(live: Recipe[], seed: Recipe[]): { recipes: Recipe[]; mutated: boolean } {
  let recipes = live;
  let mutated = false;

  const renamed = recipes.map(recipe => {
    const result = renameRecipe(recipe);
    if (result.mutated) mutated = true;
    return result.recipe;
  });
  recipes = renamed;

  const ids = new Set(recipes.map(r => r.id));
  const missing = seed.filter(r => (r.id === MIDNIGHT_SHAKER_ID || r.id === CHAMPAGNE_PROBLEM_ID) && !ids.has(r.id));
  if (missing.length > 0) {
    recipes = [...recipes, ...missing];
    mutated = true;
  }

  const flavored = appendChampagneProblemFlavorRow(recipes);
  if (flavored.mutated) {
    recipes = flavored.recipes;
    mutated = true;
  }

  return { recipes, mutated };
}

const CHAMPAGNE_FLAVOR_ROW = {
  label: CHAMPAGNE_PROBLEM_NAME,
  values: ['Monin White Peach, 1883 Passionfruit', 'Two-way'],
};

/** Append Champagne Problem to Energy Drink Menu Flavors if that card exists and the row is missing. */
export function appendChampagneProblemFlavorRow(recipes: Recipe[]): { recipes: Recipe[]; mutated: boolean } {
  const idx = recipes.findIndex(r => r.id === 'r-energy-flavors');
  if (idx === -1) return { recipes, mutated: false };
  const card = recipes[idx];
  const rows = card.gridRows ? [...card.gridRows] : [];
  const already = rows.some(row =>
    /champagne problem/i.test(row.label) || /peach champagne energy/i.test(row.label)
  );
  if (already) {
    const renamedRows = rows.map(row => ({
      ...row,
      label: renamePeachChampagneText(row.label),
      values: row.values.map(renamePeachChampagneText),
    }));
    const changed = renamedRows.some((row, i) => row.label !== rows[i].label || row.values.join() !== rows[i].values.join());
    if (!changed) return { recipes, mutated: false };
    const next = recipes.slice();
    next[idx] = { ...card, gridRows: renamedRows };
    return { recipes: next, mutated: true };
  }
  const next = recipes.slice();
  next[idx] = { ...card, gridRows: [...rows, CHAMPAGNE_FLAVOR_ROW] };
  return { recipes: next, mutated: true };
}

function isCoffeeBarSection(section: ManualSection): boolean {
  return section.id === 's-5' || String(section.number) === '5';
}

function isNotCoffeeSection(section: ManualSection): boolean {
  return section.id === 's-7' || String(section.number) === '7';
}

function appendHeading(content: string, heading: string, block: string): { content: string; mutated: boolean } {
  const renamed = renamePeachChampagneText(content);
  let next = renamed;
  let mutated = renamed !== content;
  if (!next.includes(heading)) {
    next = `${next.replace(/\s+$/, '')}\n\n${block}`;
    mutated = true;
  }
  return { content: next, mutated };
}

/** Append-only drink builds on live §5 / §7. Other sections stay as managers saved them. */
export function appendDec31DrinksToManual(live: ManualSection[]): { next: ManualSection[]; mutated: boolean } {
  if (!Array.isArray(live) || live.length === 0) return { next: live, mutated: false };
  let mutated = false;
  const next = live.map(section => {
    const renamedContent = renamePeachChampagneText(section.content || '');
    const renamedTitle = renamePeachChampagneText(section.title || '');
    let content = renamedContent;
    let title = renamedTitle;
    let sectionMutated = renamedContent !== (section.content || '') || renamedTitle !== (section.title || '');

    if (isCoffeeBarSection(section)) {
      const appended = appendHeading(content, MANUAL_MIDNIGHT_HEADING, MANUAL_MIDNIGHT_MD);
      content = appended.content;
      sectionMutated = sectionMutated || appended.mutated;
    }
    if (isNotCoffeeSection(section)) {
      const appended = appendHeading(content, MANUAL_CHAMPAGNE_HEADING, MANUAL_CHAMPAGNE_MD);
      content = appended.content;
      sectionMutated = sectionMutated || appended.mutated;
    }

    if (!sectionMutated) return section;
    mutated = true;
    return { ...section, title, content };
  });
  return { next, mutated };
}

function renameUnknown(value: unknown): { value: unknown; mutated: boolean } {
  if (typeof value === 'string') {
    const next = renamePeachChampagneText(value);
    return { value: next, mutated: next !== value };
  }
  if (Array.isArray(value)) {
    let mutated = false;
    const next = value.map(item => {
      const result = renameUnknown(item);
      if (result.mutated) mutated = true;
      return result.value;
    });
    return { value: next, mutated };
  }
  if (value && typeof value === 'object') {
    let mutated = false;
    const next: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const result = renameUnknown(child);
      if (result.mutated) mutated = true;
      next[key] = result.value;
    }
    return { value: next, mutated };
  }
  return { value, mutated: false };
}

/** Append the new drinks to Academy Module 14 menu reference. Other lessons stay as stored. */
export function appendDec31DrinksToCurriculum(modules: TrainingModule[]): { modules: TrainingModule[]; mutated: boolean } {
  if (!Array.isArray(modules) || modules.length === 0) return { modules, mutated: false };

  const renamed = renameUnknown(modules) as { value: TrainingModule[]; mutated: boolean };
  let mutated = renamed.mutated;
  const next = renamed.value.map(mod => {
    if (mod.id !== 'm-menu-knowledge') return mod;
    let moduleMutated = false;
    const lessons = mod.lessons.map(lesson => {
      if (lesson.id !== 'l-menu-reference' || !lesson.content) return lesson;
      if (lesson.content.includes(ACADEMY_DRINKS_HEADING) && lesson.content.includes(MIDNIGHT_SHAKER_NAME) && lesson.content.includes(CHAMPAGNE_PROBLEM_NAME)) {
        return lesson;
      }
      moduleMutated = true;
      const content = lesson.content.includes(ACADEMY_DRINKS_HEADING)
        ? lesson.content
        : `${lesson.content.replace(/\s+$/, '')}\n\n${ACADEMY_DRINKS_BLOCK}`;
      return { ...lesson, content };
    });
    if (!moduleMutated) return mod;
    mutated = true;
    return { ...mod, lessons };
  });

  return { modules: next, mutated };
}
