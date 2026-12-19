/**
 * One checklist's form must never write into, or finalize, another checklist.
 *
 * Real cases: Little Elm Nov 24 Mid-Shift taps finalized the Tuesday Deep Clean;
 * Prosper Nov 23 Deep Clean taps finalized Closing. Dec 18 Prosper close also
 * stored Little Elm closing task ids after a store switch left the old form state.
 *
 * Run: npx --yes tsx scripts/verify-checklist-crosswrite.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findExistingSubmissionForSave,
  keepTaskResultsForTemplate,
  submissionIdForTemplate,
} from '../utils/logbookSubmitGuard.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

type Row = { id: string; templateId: string; storeId: string; date: string; status: string; taskIds: string[] };

const STORE = 'store-elm';
const DEEP = 'ct-tue-store-elm';
const MID = 'ct-new-1786903263232';
const DATE = '2026-11-24';

let seq = 0;
function save(rows: Row[], data: { id?: string; templateId: string; targetDate: string; taskIds: string[]; isFinal: boolean }): Row[] {
  const { existing, idMismatch } = findExistingSubmissionForSave(rows, data, STORE);
  const row: Row = existing
    ? { ...existing, taskIds: data.taskIds, status: data.isFinal ? 'PENDING' : 'DRAFT' }
    : {
        id: (!idMismatch && data.id) || `sub-new-${++seq}`,
        templateId: data.templateId,
        storeId: STORE,
        date: data.targetDate,
        status: data.isFinal ? 'PENDING' : 'DRAFT',
        taskIds: data.taskIds,
      };
  return [row, ...rows.filter(r => r.id !== row.id)];
}

let rows: Row[] = [
  { id: 'sub-deep', templateId: DEEP, storeId: STORE, date: DATE, status: 'DRAFT', taskIds: ['tue-1'] },
];

assert(submissionIdForTemplate('sub-deep', MID, rows) === undefined, 'a Deep Clean draft id must not be used by the Mid-Shift form');
assert(submissionIdForTemplate('sub-deep', DEEP, rows) === 'sub-deep', 'the Deep Clean form keeps its own draft id');
assert(submissionIdForTemplate('sub-unknown', MID, rows) === 'sub-unknown', 'an id not in the local list yet passes through');
assert(submissionIdForTemplate(null, MID, rows) === undefined, 'no id stays no id');

const midTasks = ['t-1786903468714', 't-1786903518330'];
rows = save(rows, { id: 'sub-deep', templateId: MID, targetDate: DATE, taskIds: midTasks, isFinal: true });
const deep = rows.find(r => r.id === 'sub-deep')!;
const mid = rows.find(r => r.templateId === MID)!;
assert(deep.status === 'DRAFT', 'Mid-Shift Submit must not finalize the Deep Clean draft');
assert(deep.taskIds.join() === 'tue-1', 'Deep Clean draft keeps only its own tasks');
assert(mid && mid.status === 'PENDING' && mid.id !== 'sub-deep', 'Mid-Shift is saved as its own submitted row');

rows = [
  { id: 'sub-close', templateId: 'ct-closing-store-prosper', storeId: STORE, date: '2026-11-23', status: 'DRAFT', taskIds: ['c-food-waste'] },
  { id: 'sub-mon', templateId: 'ct-mon-store-prosper', storeId: STORE, date: '2026-11-23', status: 'DRAFT', taskIds: [] },
];
const pick = findExistingSubmissionForSave(rows, { id: 'sub-close', templateId: 'ct-mon-store-prosper', targetDate: '2026-11-23' }, STORE);
assert(pick.idMismatch && pick.existing?.id === 'sub-mon', 'Monday Deep Clean save goes to the Monday draft, not the Closing draft');
const same = findExistingSubmissionForSave(rows, { id: 'sub-close', templateId: 'ct-closing-store-prosper', targetDate: '2026-11-23' }, STORE);
assert(!same.idMismatch && same.existing?.id === 'sub-close', 'Closing save by its own id still works');

const yesterday = findExistingSubmissionForSave(
  [{ id: 'sub-old', templateId: MID, storeId: STORE, date: '2026-11-23', status: 'PENDING', taskIds: [] }],
  { id: 'sub-old', templateId: MID, targetDate: '2026-11-24' },
  STORE,
);
assert(yesterday.idMismatch && !yesterday.existing, 'yesterday\'s submitted id must not be reused for today');
assert(
  submissionIdForTemplate('sub-old', MID, [{ id: 'sub-old', templateId: MID, date: '2026-11-23' }], '2026-11-24') === undefined,
  'a submission id from another business date must not be reused',
);

const prosperClose = { id: 'ct-closing-store-prosper', tasks: [{ id: 't-prosper-close' }, { id: 'c-food-waste' }] };
const elmClose = { id: 'ct-closing-store-elm', tasks: [{ id: 'c-1' }, { id: 'c-8' }] };
const kept = keepTaskResultsForTemplate(
  [{ taskId: 't-prosper-close' }, { taskId: 'c-1' }, { taskId: 'removed-task' }],
  prosperClose,
  [prosperClose, elmClose],
);
assert(kept.map(r => r.taskId).join() === 't-prosper-close,removed-task', 'other checklist task ids are dropped; a removed task id is kept');

const here = dirname(fileURLToPath(import.meta.url));
const ops = readFileSync(join(here, '../components/OpsView.tsx'), 'utf8');
assert(!/activeSubmissionId \|\| undefined/.test(ops), 'OpsView must not send the raw activeSubmissionId');
assert(/onClick=\{\(\) => openTemplate\(tpl\)\}/.test(ops), 'grid opens checklists through openTemplate');
assert(/if \(!isSaving\) openTemplate\(null\)/.test(ops), 'close button leaves through openTemplate');
const openFn = ops.slice(ops.indexOf('const openTemplate'), ops.indexOf('const openTemplate') + 900);
for (const needle of ['setActiveSubmissionId(null)', 'setResponses({})', 'responsesRef.current = {}', 'lastSyncedSubmissionRef.current = null']) {
  assert(openFn.includes(needle), `openTemplate must reset: ${needle}`);
}
const app = readFileSync(join(here, '../App.tsx'), 'utf8');
assert(/findExistingSubmissionForSave<ChecklistSubmission>\(submissions, data, currentStoreId\)/.test(app), 'App save uses the template-checked lookup');
assert(/keepTaskResultsForTemplate\(/.test(app), 'App save drops task ids from another checklist');

console.log('verify-checklist-crosswrite: ok');
