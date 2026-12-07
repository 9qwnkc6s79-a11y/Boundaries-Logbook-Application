/**
 * Smoke: one-time offboard marks Heath, Rafael Martinez, Gabriela Toledo,
 * Aubrey Balser, and Alexis Oettel inactive and offboarded. Toast roster
 * sync never reactivates them. Megan Scheuermann, Gabriel Logan, Daniel,
 * and Rafael Peralta stay active.
 * Run: npx tsx scripts/verify-heath-offboard.ts
 */
import { readFileSync } from 'node:fs';
import {
  ALEXIS_OFFBOARD_KEY,
  ALEXIS_USER_ID,
  AUBREY_OFFBOARD_KEY,
  AUBREY_USER_ID,
  GABRIELA_OFFBOARD_KEY,
  HEATH_OFFBOARD_KEY,
  HEATH_USER_ID,
  OFFBOARD_TARGETS,
  RAFAEL_OFFBOARD_KEY,
  RAFAEL_USER_ID,
  RETIRED_RAFAEL_OFFBOARD_KEY,
  findUserForOffboard,
  isRunnableOffboardTarget,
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
assert(RETIRED_RAFAEL_OFFBOARD_KEY === 'userOffboard-rafael-martinez-v1', 'rafael v1 marker key');
assert(RAFAEL_OFFBOARD_KEY === 'userOffboard-rafael-martinez-v2' && RAFAEL_USER_ID === 'toast-274f9645-30ca-41b7-92ed-a0a0abbca147', 'rafael v2 id');
assert(GABRIELA_OFFBOARD_KEY === 'userOffboard-gabriela-toledo-v1', 'gabriela marker key');
assert(AUBREY_OFFBOARD_KEY === 'userOffboard-aubrey-balser-v1' && AUBREY_USER_ID === 'u-1790701937759-w0korf', 'aubrey id');
assert(ALEXIS_OFFBOARD_KEY === 'userOffboard-alexis-oettel-v1' && ALEXIS_USER_ID === 'u-1791654861620', 'alexis id');
assert(
  OFFBOARD_TARGETS.map(t => t.key).join(',') === [
    HEATH_OFFBOARD_KEY,
    RAFAEL_OFFBOARD_KEY,
    GABRIELA_OFFBOARD_KEY,
    AUBREY_OFFBOARD_KEY,
    ALEXIS_OFFBOARD_KEY,
  ].join(','),
  'target list is Heath, Rafael v2, Gabriela, Aubrey, Alexis',
);
assert(!OFFBOARD_TARGETS.some(t => t.key === RETIRED_RAFAEL_OFFBOARD_KEY), 'v1 email entry is not a target');
assert(
  !OFFBOARD_TARGETS.some(t => (t.match.email || '').toLowerCase() === 'rafael@boundariescoffee.com'),
  'work email is not a match key',
);

const heathTarget = OFFBOARD_TARGETS.find(t => t.key === HEATH_OFFBOARD_KEY)!;
const rafaelTarget = OFFBOARD_TARGETS.find(t => t.key === RAFAEL_OFFBOARD_KEY)!;
const gabrielaTarget = OFFBOARD_TARGETS.find(t => t.key === GABRIELA_OFFBOARD_KEY)!;
const aubreyTarget = OFFBOARD_TARGETS.find(t => t.key === AUBREY_OFFBOARD_KEY)!;
const alexisTarget = OFFBOARD_TARGETS.find(t => t.key === ALEXIS_OFFBOARD_KEY)!;
assert(heathTarget.match.id === HEATH_USER_ID, 'Heath still matches his user id');
assert(heathTarget.match.email === 'heath.marcom@yahoo.com', 'Heath email key');
assert(heathTarget.match.toastEmployeeGuid === 'd8ea20c8-8aa2-447f-bb2f-18b76033e60f', 'Heath Toast GUID');
assert(rafaelTarget.match.id === RAFAEL_USER_ID, 'Rafael matches by BrewShift id');
assert(rafaelTarget.match.email === undefined && rafaelTarget.match.toastEmployeeGuid === undefined && rafaelTarget.match.name === undefined, 'Rafael is id only');
assert(gabrielaTarget.match.id === undefined, 'Gabriela match is unchanged');
assert(gabrielaTarget.match.email === undefined && gabrielaTarget.match.toastEmployeeGuid === undefined, 'Gabriela has no strong key');
assert(gabrielaTarget.match.name === 'Gabriela Toledo', 'Gabriela matches exact full name');
assert(aubreyTarget.match.id === AUBREY_USER_ID && aubreyTarget.match.email === undefined && aubreyTarget.match.name === undefined && aubreyTarget.match.toastEmployeeGuid === undefined, 'Aubrey is id only');
assert(alexisTarget.match.id === ALEXIS_USER_ID && alexisTarget.match.email === undefined && alexisTarget.match.name === undefined && alexisTarget.match.toastEmployeeGuid === undefined, 'Alexis is id only');
for (const target of [heathTarget, rafaelTarget, gabrielaTarget, aubreyTarget, alexisTarget]) {
  assert(isRunnableOffboardTarget(target), `${target.label} can run`);
}
assert(
  !isRunnableOffboardTarget({ key: RETIRED_RAFAEL_OFFBOARD_KEY, label: 'Rafael Martinez', match: { email: 'rafael@boundariescoffee.com' } }),
  'v1 email entry cannot run',
);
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

const RAFAEL_TOAST_GUID = '274f9645-30ca-41b7-92ed-a0a0abbca147';
const rafael = user({
  id: RAFAEL_USER_ID,
  name: 'Rafael Martinez',
  email: 'rafael.personal@example.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
  toastEmployeeGuid: RAFAEL_TOAST_GUID,
  password: 'hashed-rafael',
});
const otherRafael = user({
  id: 'u-rafael-other',
  name: 'Rafael Martinez',
  email: 'rafael.martinez@boundariescoffee.com',
  role: UserRole.TRAINEE,
  toastEmployeeGuid: 'guid-other-rafael',
});
const rafaelWorkEmail = user({
  id: 'u-rafael-work-email',
  name: 'Rafael Martinez',
  email: 'rafael@boundariescoffee.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
  toastEmployeeGuid: RAFAEL_TOAST_GUID,
});
const rafaelPeralta = user({
  id: 'u-rafael-peralta',
  name: 'Rafael Peralta',
  email: 'rafael.peralta@boundariescoffee.com',
  role: UserRole.TRAINEE,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-rafael-peralta',
});
const aubrey = user({
  id: AUBREY_USER_ID,
  name: 'Aubrey Balser',
  email: 'aubrey.balser@example.com',
  role: UserRole.TRAINEE,
  storeId: 'store-prosper',
  toastEmployeeGuid: 'guid-aubrey',
});
const alexis = user({
  id: ALEXIS_USER_ID,
  name: 'Alexis Oettel',
  email: 'alexis.oettel@example.com',
  role: UserRole.TRAINEE,
  storeId: 'store-elm',
  toastEmployeeGuid: 'guid-alexis',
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

const roster = [heath, rafael, otherRafael, rafaelWorkEmail, rafaelPeralta, gabriela, aubrey, alexis, megan, gabriel, daniel];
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
assert(findUserForOffboard(roster, rafaelTarget)?.id === RAFAEL_USER_ID, 'Rafael found by BrewShift id');
assert(findUserForOffboard([rafaelWorkEmail, otherRafael, rafaelPeralta], rafaelTarget) === undefined, 'Rafael id matches nobody else');
assert(findUserForOffboard([rafaelWorkEmail], rafaelTarget) === undefined, 'work email and Toast GUID do not select Rafael');
assert(
  findUserForOffboard([user({ ...rafael, id: RAFAEL_TOAST_GUID, toastEmployeeGuid: RAFAEL_TOAST_GUID })], rafaelTarget) === undefined,
  'bare Toast GUID is not the BrewShift id',
);
assert(
  findUserForOffboard([user({ ...rafael, id: `${RAFAEL_USER_ID}-extra` })], rafaelTarget) === undefined,
  'a longer Rafael id does not match',
);
const retiredEmailTarget: OffboardTarget = {
  key: RETIRED_RAFAEL_OFFBOARD_KEY,
  label: 'Rafael Martinez',
  match: { email: 'rafael@boundariescoffee.com', name: 'Rafael Martinez' },
};
assert(findUserForOffboard([rafaelWorkEmail, rafael], retiredEmailTarget) === undefined, 'retired v1 entry matches nobody');
assert(planOffboard([rafaelWorkEmail, rafael], [retiredEmailTarget]).length === 0, 'retired v1 entry is not planned');
assert(findUserForOffboard(roster, aubreyTarget)?.id === AUBREY_USER_ID, 'Aubrey found by BrewShift id');
assert(
  findUserForOffboard([
    user({ ...aubrey, id: 'u-1790701937759', name: 'Aubrey Balser' }),
    user({ ...aubrey, id: `${AUBREY_USER_ID}-other`, name: 'Aubrey Balser', email: 'other.aubrey@example.com' }),
    rafaelPeralta,
    megan,
    gabriel,
    daniel,
  ], aubreyTarget) === undefined,
  'Aubrey id matches nobody else',
);
assert(findUserForOffboard(roster, alexisTarget)?.id === ALEXIS_USER_ID, 'Alexis found by BrewShift id');
assert(
  findUserForOffboard([
    user({ ...alexis, id: 'u-bunni', name: 'Bunni Oettel' }),
    user({ ...alexis, id: 'u-alexis-name', name: 'Alexis Oettel', email: 'other.alexis@example.com' }),
    user({ ...alexis, id: `${ALEXIS_USER_ID}-extra` }),
    user({ ...alexis, id: 'u-179165486162' }),
    rafaelPeralta,
    megan,
    gabriel,
    daniel,
  ], alexisTarget) === undefined,
  'Alexis id matches nobody else',
);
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
  match: { toastEmployeeGuid: 'GUID-AUBREY', name: 'Megan Scheuermann' },
};
assert(findUserForOffboard(roster, guidTarget)?.id === aubrey.id, 'Toast GUID matches and the unused name does not');
const splitTarget: OffboardTarget = {
  key: 'userOffboard-split',
  label: 'Split',
  match: { email: rafael.email, toastEmployeeGuid: gabriel.toastEmployeeGuid },
};
assert(findUserForOffboard(roster, splitTarget) === undefined, 'email and Toast GUID pointing at two people matches nobody');
const sameTarget: OffboardTarget = {
  key: 'userOffboard-same',
  label: 'Same',
  match: { email: rafael.email, toastEmployeeGuid: RAFAEL_TOAST_GUID },
};
assert(findUserForOffboard([rafael], sameTarget)?.id === rafael.id, 'email and Toast GUID on the same user match');
assert(
  findUserForOffboard([daniel], { key: 'x', label: 'Owner', match: { email: DANIEL_EMAIL } }) === undefined,
  'protected owner is never selected',
);

const plan = planOffboard(roster);
const plannedIds = plan.map(row => row.user.id);
assert(
  [HEATH_USER_ID, rafael.id, gabriela.id, aubrey.id, alexis.id].every(id => plannedIds.includes(id)),
  'plan includes Heath, Rafael, Gabriela, Aubrey, and Alexis',
);
assert(!plannedIds.includes(megan.id) && !plannedIds.includes(gabriel.id), 'Megan and Gabriel are not in the plan');
assert(
  !plannedIds.includes(otherRafael.id) && !plannedIds.includes(rafaelWorkEmail.id) && !plannedIds.includes(rafaelPeralta.id) && !plannedIds.includes(daniel.id),
  'same-name Rafael, the work-email account, Rafael Peralta, and Daniel are not in the plan',
);

const next = roster.map(row => {
  const hit = plan.find(item => item.user.id === row.id);
  return hit ? offboardedUser(row, AT) : row;
});
for (const kept of [megan, gabriel, otherRafael, rafaelWorkEmail, rafaelPeralta, daniel]) {
  const after = next.find(row => row.id === kept.id)!;
  assert(after.active === true && after.offboarded !== true && after.role === kept.role, `${kept.name} stays active`);
  assert(after === kept, `${kept.name} record is not rewritten`);
}
for (const id of [rafael.id, gabriela.id, aubrey.id, alexis.id, HEATH_USER_ID]) {
  const after = next.find(row => row.id === id)!;
  assert(after.active === false && after.offboarded === true && after.offboardedAt === AT && after.role === UserRole.TRAINEE, `${id} offboarded`);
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
  { guid: rafael.toastEmployeeGuid!, name: 'Rafael Martinez', firstName: 'Rafael', lastName: 'Martinez', email: 'rafael@boundariescoffee.com', storeId: 'store-elm', deleted: false },
  { guid: gabriela.toastEmployeeGuid!, name: 'Gabriela Toledo', firstName: 'Gabriela', lastName: 'Toledo', email: gabriela.email, storeId: 'store-elm', deleted: false },
  { guid: aubrey.toastEmployeeGuid!, name: 'Aubrey Balser', firstName: 'Aubrey', lastName: 'Balser', email: aubrey.email, storeId: 'store-prosper', deleted: false },
  { guid: alexis.toastEmployeeGuid!, name: 'Bunni Oettel', firstName: 'Bunni', lastName: 'Oettel', email: alexis.email, storeId: 'store-elm', deleted: false },
  { guid: megan.toastEmployeeGuid!, name: 'Megan Scheuermann', firstName: 'Megan', lastName: 'Scheuermann', email: megan.email, storeId: 'store-elm', deleted: false },
  { guid: gabriel.toastEmployeeGuid!, name: 'Gabriel Logan', firstName: 'Gabriel', lastName: 'Logan', email: gabriel.email, storeId: 'store-elm', deleted: false },
  { guid: rafaelPeralta.toastEmployeeGuid!, name: 'Rafael Peralta', firstName: 'Rafael', lastName: 'Peralta', email: rafaelPeralta.email, storeId: 'store-elm', deleted: false },
  { guid: 'g2', name: 'X', firstName: 'X', lastName: 'Y', email: 'x@x', storeId: 'store-prosper', deleted: false },
] as any;
const offRafael = offboardedUser(rafael, AT);
const offGabriela = offboardedUser(gabriela, AT);
const offAubrey = offboardedUser(aubrey, AT);
const offAlexis = offboardedUser(alexis, AT);
const keptActive = [megan, gabriel, daniel, rafaelPeralta];
const d = decideToastRosterSync([off, offRafael, offGabriela, offAubrey, offAlexis, ...keptActive, other], toast);
assert(d.kind === 'apply', 'apply');
for (const id of [HEATH_USER_ID, rafael.id, gabriela.id, aubrey.id, alexis.id]) {
  assert(!d.reactivate.some(u => u.id === id), `roster sync must not reactivate offboarded ${id}`);
}
assert(d.reactivate.some(u => u.id === 'u-x'), 'normal inactive Toast user still reactivates');
assert(
  !d.create.some(c => [heath.email, rafael.email, gabriela.email, aubrey.email, alexis.email, 'rafael@boundariescoffee.com'].includes(c.email)),
  'no duplicate accounts for offboarded people',
);
assert(
  !d.deactivate.some(u => keptActive.some(kept => kept.id === u.id)),
  'Megan, Gabriel, Daniel, and Rafael Peralta stay on the Toast roster',
);
for (const kept of keptActive) {
  assert(kept.active === true && !kept.offboarded, `${kept.name} flags unchanged`);
}
const archived = decideToastRosterSync(
  [offAubrey, offAlexis, megan, gabriel],
  [
    { guid: aubrey.toastEmployeeGuid!, name: 'Aubrey Balser', firstName: 'Aubrey', lastName: 'Balser', email: aubrey.email, storeId: 'store-prosper', deleted: true },
    { guid: alexis.toastEmployeeGuid!, name: 'Bunni Oettel', firstName: 'Bunni', lastName: 'Oettel', email: alexis.email, storeId: 'store-elm', deleted: true },
    { guid: megan.toastEmployeeGuid!, name: 'Megan Scheuermann', firstName: 'Megan', lastName: 'Scheuermann', email: megan.email, storeId: 'store-elm', deleted: false },
    { guid: gabriel.toastEmployeeGuid!, name: 'Gabriel Logan', firstName: 'Gabriel', lastName: 'Logan', email: gabriel.email, storeId: 'store-elm', deleted: false },
  ] as any,
);
assert(archived.kind === 'apply', 'archived toast rows still leave a roster decision');
assert(!archived.reactivate.some(u => u.id === aubrey.id || u.id === alexis.id), 'archived Toast rows do not reactivate offboarded users');
assert(!archived.create.some(c => c.emp.name === 'Aubrey Balser' || c.emp.name === 'Bunni Oettel'), 'archived Toast rows do not create accounts');

const db = readFileSync(new URL('../services/db.ts', import.meta.url), 'utf8');
const start = db.indexOf('async ensureOffboardedUsers');
const end = db.indexOf('async fetchAuditFeedback');
assert(start > 0 && end > start, 'offboard function sits ahead of audit feedback');
const fn = db.slice(start, end);
assert(fn.includes('for (const target of OFFBOARD_TARGETS)'), 'walks the shared target list');
assert(fn.includes('findUserForOffboard'), 'matches through the conservative finder');
assert(fn.includes('if (!isRunnableOffboardTarget(target)) continue;'), 'retired targets are skipped');
assert(fn.indexOf('if (!isRunnableOffboardTarget(target)) continue;') < fn.indexOf('this.remoteGet<{ done: boolean }>(target.key'), 'retired key is skipped before the marker read');
assert(fn.indexOf('if (!isRunnableOffboardTarget(target)) continue;') < fn.indexOf('this.remoteSet(target.key'), 'retired key is skipped before the marker write');
assert(!fn.includes('userOffboard-rafael-martinez-v1'), 'migration does not write the v1 marker');
assert(!fn.includes('rafael@boundariescoffee.com'), 'migration does not match the work email');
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
