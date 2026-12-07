/**
 * Smoke: one-time offboard marks Heath, Rafael Martinez, and Gabriela Toledo
 * inactive and offboarded. Toast roster sync never reactivates them.
 * Megan Scheuermann and Gabriel Logan stay active.
 * Run: npx tsx scripts/verify-heath-offboard.ts
 */
import { readFileSync } from 'node:fs';
import {
  GABRIELA_OFFBOARD_KEY,
  HEATH_OFFBOARD_KEY,
  HEATH_USER_ID,
  OFFBOARD_TARGETS,
  RAFAEL_OFFBOARD_KEY,
  findUserForOffboard,
  needsOffboard,
  normalizeOffboardName,
  offboardedUser,
  planOffboard,
  type OffboardTarget,
} from '../utils/userOffboard.ts';
import { DANIEL_EMAIL, DANIEL_USER_ID, decideToastRosterSync } from '../utils/toastRosterSync.ts';
import { UserRole } from '../types.ts';
import type { User } from '../types.ts';

function assert(c: unknown, m: string): asserts c {
  if (!c) throw new Error(m);
}

function user(partial: Partial<User> & Pick<User, 'id' | 'name' | 'email'>): User {
  return {
    role: UserRole.TRAINEE,
    storeId: 'store-elm',
    active: true,
    ...partial,
  };
}

const AT = '2026-12-07T18:00:00.000Z';

assert(HEATH_OFFBOARD_KEY === 'userOffboard-heath-marcom-v1' && HEATH_USER_ID === 'u-1785790050563-vha7b5', 'heath ids');
assert(RAFAEL_OFFBOARD_KEY === 'userOffboard-rafael-martinez-v1', 'rafael marker key');
assert(GABRIELA_OFFBOARD_KEY === 'userOffboard-gabriela-toledo-v1', 'gabriela marker key');
assert(
  OFFBOARD_TARGETS.map(t => t.key).join(',') === [HEATH_OFFBOARD_KEY, RAFAEL_OFFBOARD_KEY, GABRIELA_OFFBOARD_KEY].join(','),
  'target list is Heath, Rafael, Gabriela only',
);

const heathTarget = OFFBOARD_TARGETS.find(t => t.key === HEATH_OFFBOARD_KEY)!;
const rafaelTarget = OFFBOARD_TARGETS.find(t => t.key === RAFAEL_OFFBOARD_KEY)!;
const gabrielaTarget = OFFBOARD_TARGETS.find(t => t.key === GABRIELA_OFFBOARD_KEY)!;
assert(heathTarget.match.id === HEATH_USER_ID, 'Heath still matches his user id');
assert(heathTarget.match.email === 'heath.marcom@yahoo.com', 'Heath email key');
assert(heathTarget.match.toastEmployeeGuid === 'd8ea20c8-8aa2-447f-bb2f-18b76033e60f', 'Heath Toast GUID');
assert(rafaelTarget.match.email === 'rafael@boundariescoffee.com', 'Rafael matches by email');
assert(gabrielaTarget.match.email === undefined && gabrielaTarget.match.toastEmployeeGuid === undefined, 'Gabriela has no strong key');
assert(gabrielaTarget.match.name === 'Gabriela Toledo', 'Gabriela matches exact full name');
assert(normalizeOffboardName('  Gabriela   Toledo ') === 'gabriela toledo', 'name normalization');

const heath = user({
  id: HEATH_USER_ID,
  name: 'Heath Marcom',
  email: 'heath.marcom@yahoo.com',
  role: UserRole.ADMIN,
  storeId: 'store-prosper',
  active: true,
  toastEmployeeGuid: 'd8ea20c8-8aa2-447f-bb2f-18b76033e60f',
  password: 'hashed-heath',
});
const off = offboardedUser(heath, '2026-10-17T00:00:00Z');
assert(off.active === false && off.role === UserRole.TRAINEE && off.offboarded === true, 'offboarded fields');
assert(off.offboardedAt === '2026-10-17T00:00:00Z', 'offboardedAt timestamp');
assert(off.id === heath.id && off.email === heath.email && off.toastEmployeeGuid === heath.toastEmployeeGuid, 'identity kept');
assert(off.password === heath.password && off.storeId === heath.storeId && off.name === heath.name, 'history-bearing fields kept');
assert(needsOffboard(heath) && !needsOffboard(off), 'needsOffboard');
assert(needsOffboard({ ...off, offboardedAt: undefined }), 'missing timestamp still needs the write');
assert(needsOffboard({ ...off, offboarded: undefined, active: false, role: UserRole.TRAINEE }), 'inactive without the flag still needs the write');

const asRecord = (value: User): Record<string, unknown> => value as unknown as Record<string, unknown>;
const heathRecord = asRecord(heath);
const offRecord = asRecord(off);
const diff = [...new Set([...Object.keys(heathRecord), ...Object.keys(offRecord)])]
  .filter(key => heathRecord[key] !== offRecord[key])
  .sort();
assert(diff.join(',') === 'active,offboarded,offboardedAt,role', `offboard write changes only active, role, offboarded, offboardedAt (got ${diff.join(',')})`);

const rafael = user({
  id: 'u-rafael',
  name: 'Rafael Martinez',
  email: 'rafael@boundariescoffee.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-rafael',
  password: 'hashed-rafael',
});
const otherRafael = user({
  id: 'u-rafael-other',
  name: 'Rafael Martinez',
  email: 'rafael.martinez@boundariescoffee.com',
  role: UserRole.TRAINEE,
  toastEmployeeGuid: 'guid-other-rafael',
});
const gabriela = user({
  id: 'u-gabriela',
  name: 'Gabriela Toledo',
  email: 'gabriela.toledo@gmail.com',
  role: UserRole.TRAINEE,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-gabriela',
});
const gabrielaInactive = user({
  ...gabriela,
  id: 'u-gabriela-inactive',
  email: 'gabriela.old@gmail.com',
  active: false,
  toastEmployeeGuid: 'guid-gabriela-old',
});
const megan = user({
  id: 'u-megan',
  name: 'Megan Scheuermann',
  email: 'megan.scheuermann@boundariescoffee.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-megan',
});
const gabriel = user({
  id: 'u-gabriel',
  name: 'Gabriel Logan',
  email: 'gabriel.logan@boundariescoffee.com',
  role: UserRole.TRAINEE,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-gabriel',
});
const daniel = user({
  id: DANIEL_USER_ID,
  name: 'Daniel',
  email: DANIEL_EMAIL,
  role: UserRole.ADMIN,
  storeId: 'store-elm',
});

const roster = [heath, rafael, otherRafael, gabriela, megan, gabriel, daniel];
assert(findUserForOffboard(roster, heathTarget)?.id === HEATH_USER_ID, 'Heath found by his id');
assert(
  findUserForOffboard([{ ...heath, email: 'moved@example.com' }], heathTarget)?.id === HEATH_USER_ID,
  'Heath id still matches after an email change',
);
assert(
  findUserForOffboard(
    [{ ...heath, email: 'moved@example.com' }, user({ id: 'u-email-thief', name: 'Not Heath', email: heath.email, toastEmployeeGuid: heath.toastEmployeeGuid })],
    heathTarget,
  )?.id === HEATH_USER_ID,
  'Heath id is the only match; a reused email or Toast GUID is not selected',
);
assert(findUserForOffboard(roster, rafaelTarget)?.id === rafael.id, 'Rafael found by email');
assert(
  findUserForOffboard([{ ...rafael, email: 'Rafael@BoundariesCoffee.com' }], rafaelTarget)?.id === rafael.id,
  'Rafael email match is case-insensitive',
);
assert(findUserForOffboard([otherRafael], rafaelTarget) === undefined, 'email miss does not fall through to the shared name');
assert(findUserForOffboard(roster, gabrielaTarget)?.id === gabriela.id, 'Gabriela found by exact full name');
assert(
  findUserForOffboard([user({ ...gabriela, name: '  gabriela   toledo' })], gabrielaTarget)?.id === gabriela.id,
  'exact name allows case and whitespace only',
);

for (const name of ['Gabriela', 'Gabriel Toledo', 'Gabriela Toledo Smith', 'Toledo, Gabriela', 'Gabriel Logan', 'Megan Scheuermann']) {
  assert(
    findUserForOffboard([user({ id: 'u-near', name, email: 'near@example.com' })], gabrielaTarget) === undefined,
    `name ${name} is not Gabriela Toledo`,
  );
}
assert(
  findUserForOffboard(
    [gabriela, user({ ...gabriela, id: 'u-gabriela-2', email: 'second.gabriela@example.com', toastEmployeeGuid: 'guid-g2' })],
    gabrielaTarget,
  ) === undefined,
  'two exact Gabriela Toledo matches nobody',
);

const guidTarget: OffboardTarget = {
  key: 'userOffboard-guid-only',
  label: 'Guid person',
  match: { toastEmployeeGuid: 'GUID-RAFAEL', name: 'Megan Scheuermann' },
};
assert(findUserForOffboard(roster, guidTarget)?.id === rafael.id, 'Toast GUID matches and the unused name does not');
const splitTarget: OffboardTarget = {
  key: 'userOffboard-split',
  label: 'Split',
  match: { email: rafael.email, toastEmployeeGuid: gabriel.toastEmployeeGuid },
};
assert(findUserForOffboard(roster, splitTarget) === undefined, 'email and Toast GUID pointing at two people matches nobody');
const sameTarget: OffboardTarget = {
  key: 'userOffboard-same',
  label: 'Same',
  match: { email: rafael.email, toastEmployeeGuid: 'GUID-RAFAEL' },
};
assert(findUserForOffboard([rafael], sameTarget)?.id === rafael.id, 'email and Toast GUID on the same user match');
assert(
  findUserForOffboard([daniel], { key: 'x', label: 'Owner', match: { email: DANIEL_EMAIL } }) === undefined,
  'protected owner is never selected',
);

const plan = planOffboard(roster);
const plannedIds = plan.map(row => row.user.id);
assert(plannedIds.includes(HEATH_USER_ID) && plannedIds.includes(rafael.id) && plannedIds.includes(gabriela.id), 'plan includes the three leavers');
assert(!plannedIds.includes(megan.id) && !plannedIds.includes(gabriel.id), 'Megan and Gabriel are not in the plan');
assert(!plannedIds.includes(otherRafael.id) && !plannedIds.includes(daniel.id), 'same-name Rafael and Daniel are not in the plan');

const next = roster.map(row => {
  const hit = plan.find(item => item.user.id === row.id);
  return hit ? offboardedUser(row, AT) : row;
});
for (const kept of [megan, gabriel, otherRafael]) {
  const after = next.find(row => row.id === kept.id)!;
  assert(after.active === true && after.offboarded !== true && after.role === kept.role, `${kept.name} stays active`);
  assert(after === kept, `${kept.name} record is not rewritten`);
}
for (const id of [rafael.id, gabriela.id, HEATH_USER_ID]) {
  const after = next.find(row => row.id === id)!;
  assert(after.active === false && after.offboarded === true && after.offboardedAt === AT, `${id} offboarded`);
  assert(after.id === id, 'user id kept so logbook rows still point at them');
}

const alreadyOffGabriela = offboardedUser(gabriela, '2026-11-21T00:00:00Z');
assert(
  !planOffboard([alreadyOffGabriela]).some(row => row.user.id === gabriela.id),
  'already offboarded Gabriela is not written again',
);
assert(
  planOffboard([gabrielaInactive]).some(row => row.target.key === GABRIELA_OFFBOARD_KEY),
  'inactive Gabriela without the flag still gets offboarded so Toast cannot reactivate her',
);
assert(
  !planOffboard([user({ id: 'u-gone', name: 'Someone Else', email: 'else@example.com' })]).some(row => row.target.key === GABRIELA_OFFBOARD_KEY),
  'missing Gabriela matches nobody',
);

const other = user({ id: 'u-x', name: 'X', email: 'x@x', active: false, toastEmployeeGuid: 'g2' });
const toast = [
  { guid: heath.toastEmployeeGuid!, name: 'Heath Marcom', firstName: 'Heath', lastName: 'Marcom', email: heath.email, storeId: 'store-prosper', deleted: false },
  { guid: rafael.toastEmployeeGuid!, name: 'Rafael Martinez', firstName: 'Rafael', lastName: 'Martinez', email: rafael.email, storeId: 'store-elm', deleted: false },
  { guid: gabriela.toastEmployeeGuid!, name: 'Gabriela Toledo', firstName: 'Gabriela', lastName: 'Toledo', email: gabriela.email, storeId: 'store-elm', deleted: false },
  { guid: megan.toastEmployeeGuid!, name: 'Megan Scheuermann', firstName: 'Megan', lastName: 'Scheuermann', email: megan.email, storeId: 'store-elm', deleted: false },
  { guid: gabriel.toastEmployeeGuid!, name: 'Gabriel Logan', firstName: 'Gabriel', lastName: 'Logan', email: gabriel.email, storeId: 'store-elm', deleted: false },
  { guid: 'g2', name: 'X', firstName: 'X', lastName: 'Y', email: 'x@x', storeId: 'store-prosper', deleted: false },
] as any;
const offRafael = offboardedUser(rafael, AT);
const offGabriela = offboardedUser(gabriela, AT);
const d = decideToastRosterSync([off, offRafael, offGabriela, megan, gabriel, other], toast);
assert(d.kind === 'apply', 'apply');
assert(!d.reactivate.some(u => u.id === HEATH_USER_ID), 'roster sync must not reactivate offboarded Heath');
assert(!d.reactivate.some(u => u.id === rafael.id), 'roster sync must not reactivate offboarded Rafael');
assert(!d.reactivate.some(u => u.id === gabriela.id), 'roster sync must not reactivate offboarded Gabriela');
assert(d.reactivate.some(u => u.id === 'u-x'), 'normal inactive Toast user still reactivates');
assert(!d.create.some(c => c.email === heath.email || c.email === rafael.email || c.email === gabriela.email), 'no duplicate accounts for offboarded people');
assert(!d.deactivate.some(u => u.id === megan.id || u.id === gabriel.id), 'Megan and Gabriel stay on the Toast roster');
assert(megan.active === true && gabriel.active === true && !megan.offboarded && !gabriel.offboarded, 'Megan and Gabriel flags unchanged');

const db = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
const start = db.indexOf('async ensureOffboardedUsers');
const end = db.indexOf('async fetchAuditFeedback');
assert(start > 0 && end > start, 'offboard function sits ahead of audit feedback');
const fn = db.slice(start, end);
assert(fn.includes('for (const target of OFFBOARD_TARGETS)'), 'walks the shared target list');
assert(fn.includes('findUserForOffboard'), 'matches through the conservative finder');
assert(fn.includes('this.syncUser(offboardedUser('), 'uses syncUser path');
assert(fn.indexOf('this.syncUser(') < fn.indexOf('this.remoteSet(target.key'), 'marker after save');
assert(fn.includes('if (users.length === 0) return'), 'empty users read does not set markers');
assert(!fn.includes('DOC_KEYS.SUBMISSIONS') && !fn.includes('PERFORMANCE') && !fn.includes('PROGRESS'), 'history untouched');
assert(db.includes('void this.ensureOffboardedUsers()'), 'full sync runs the migration');
assert(!db.includes('ensureHeathOffboarded'), 'Heath is covered by the shared migration');

const auth = readFileSync(new URL('../api/auth-provision.ts', import.meta.url), 'utf8');
assert(auth.includes('user.active === false') && auth.includes('status(403)'), 'inactive users get 403 from auth provision');

const rosterSync = readFileSync(new URL('../utils/toastRosterSync.ts', import.meta.url), 'utf8');
assert(rosterSync.includes('!existing.offboarded'), 'roster sync skips reactivation when offboarded');

console.log('verify-heath-offboard: OK');
