/**
 * A submitted checklist locks only its own business date.
 *
 * Live cases this protects:
 * - Prosper Friday Deep Clean submitted Thu Dec 17 6:47 PM CT was stored as
 *   2026-12-11. The old 7-day lock then archived Friday Dec 18's deep clean.
 * - Prosper Dec 9 close submitted Dec 10 5:41 AM CT locked Dec 10's close,
 *   which was never filed.
 *
 * Run: npx --yes tsx scripts/verify-logbook-lock.ts
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeChecklistTargetDate,
  findSubmittedSubmissionForDate,
  shouldReplaceLocalTemplates,
} from '../utils/logbookSubmitGuard.ts';

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(message);
}

const friday = { name: 'Friday Deep Clean', type: 'WEEKLY', unlockHour: 0 };
const thursdayNight = new Date(2026, 11, 17, 18, 47, 0);
const fridayMorning = new Date(2026, 11, 18, 8, 0, 0);
assert(computeChecklistTargetDate(thursdayNight, friday) === '2026-12-11', 'Thursday still files Friday Deep Clean on last Friday');
assert(computeChecklistTargetDate(fridayMorning, friday) === '2026-12-18', 'Friday morning files Friday Deep Clean on this Friday');

const rows = [
  { id: 'sub-late-friday', templateId: 'ct-fri-store-prosper', date: '2026-12-11', status: 'PENDING', submittedAt: '2026-12-18T00:47:01.908Z' },
  { id: 'sub-close-late', templateId: 'ct-closing-store-prosper', date: '2026-12-09', status: 'PENDING', submittedAt: '2026-12-10T11:41:39.764Z' },
  { id: 'sub-close-today', templateId: 'ct-closing-store-prosper', date: '2026-12-10', status: 'DRAFT', submittedAt: undefined },
];

assert(
  findSubmittedSubmissionForDate(rows, 'ct-fri-store-prosper', '2026-12-18') === null,
  'last Friday\'s late deep clean must not lock this Friday',
);
assert(
  findSubmittedSubmissionForDate(rows, 'ct-fri-store-prosper', '2026-12-11')?.id === 'sub-late-friday',
  'last Friday stays submitted for its own date',
);
assert(
  findSubmittedSubmissionForDate(rows, 'ct-closing-store-prosper', '2026-12-10') === null,
  'a close finished after midnight must not lock the next day\'s close',
);
assert(
  findSubmittedSubmissionForDate(
    [...rows, { id: 'sub-close-done', templateId: 'ct-closing-store-prosper', date: '2026-12-10', status: 'PENDING', submittedAt: '2026-12-10T23:00:00.000Z' }],
    'ct-closing-store-prosper',
    '2026-12-10',
  )?.id === 'sub-close-done',
  'today\'s submitted close stays read-only for that date',
);

assert(shouldReplaceLocalTemplates([]) === false, 'empty template read must not blank the logbook');
assert(shouldReplaceLocalTemplates([{ id: 'ct-opening-store-elm' }]) === true, 'a real template list may replace');

const ops = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../components/OpsView.tsx'), 'utf8');
assert(/findSubmittedSubmissionForDate/.test(ops), 'OpsView locks by the current business date');
assert(!/getUnlockTime/.test(ops), 'OpsView must not lock from submittedAt plus a clock window');
assert(/SUBMITTED/.test(ops), 'a finished checklist for the current date is labeled submitted');

console.log('verify-logbook-lock: ok');
