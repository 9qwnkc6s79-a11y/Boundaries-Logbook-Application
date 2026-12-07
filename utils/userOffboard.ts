import { User, UserRole } from '../types';
import { isProtectedOwner } from './toastRosterSync';

/**
 * Marker-guarded one-time offboards.
 *
 * Each target is matched conservatively, then saved through syncUser with
 * active:false, role TRAINEE, offboarded:true, and offboardedAt. The Toast
 * roster sync will not reactivate an offboarded user. Submissions, reviews,
 * and progress are not touched.
 *
 * A BrewShift user id, when set, is the only match (this is how Heath is
 * found). Otherwise email or Toast employee GUID, when either is set, is
 * the only match: a user hits when any of those set keys equals theirs.
 * Zero hits, or more than one distinct user, matches nobody. Exact full
 * name is used only when id, email, and Toast GUID are all absent, and only
 * when exactly one user has that full name.
 *
 * Heath's marker key is unchanged, so a finished Heath migration is not repeated.
 * Gabriela's marker key and name match are unchanged.
 *
 * Rafael Martinez v1 matched only rafael@boundariescoffee.com. His BrewShift
 * user does not use that address, so the pass would match nobody and burn
 * the marker. That key is retired and is not a target. v2 matches his
 * BrewShift user id only (Toast GUID 274f9645-30ca-41b7-92ed-a0a0abbca147).
 * Aubrey Balser (store-prosper) and Alexis/Bunni Oettel (store-elm) are
 * archived in Toast and are also matched by BrewShift id only.
 */

export const HEATH_USER_ID = 'u-1785790050563-vha7b5';
export const HEATH_OFFBOARD_KEY = 'userOffboard-heath-marcom-v1';
/** Email-only marker. Not a target, and skipped if it is ever passed in. */
export const RETIRED_RAFAEL_OFFBOARD_KEY = 'userOffboard-rafael-martinez-v1';
export const RAFAEL_USER_ID = 'toast-274f9645-30ca-41b7-92ed-a0a0abbca147';
export const RAFAEL_OFFBOARD_KEY = 'userOffboard-rafael-martinez-v2';
export const GABRIELA_OFFBOARD_KEY = 'userOffboard-gabriela-toledo-v1';
export const AUBREY_USER_ID = 'u-1790701937759-w0korf';
export const AUBREY_OFFBOARD_KEY = 'userOffboard-aubrey-balser-v1';
export const ALEXIS_USER_ID = 'u-1791654861620';
export const ALEXIS_OFFBOARD_KEY = 'userOffboard-alexis-oettel-v1';

export interface OffboardMatch {
  /** BrewShift user id. Strong key. */
  id?: string;
  email?: string;
  /** Toast employee GUID. Strong key. */
  toastEmployeeGuid?: string;
  /**
   * Exact full name. Used only when id, email, and Toast GUID are all absent.
   * Compared trimmed, case-insensitive, with internal whitespace collapsed.
   */
  name?: string;
}

export interface OffboardTarget {
  key: string;
  label: string;
  match: OffboardMatch;
}

export const OFFBOARD_TARGETS: readonly OffboardTarget[] = [
  {
    key: HEATH_OFFBOARD_KEY,
    label: 'Heath Marcom',
    match: {
      id: HEATH_USER_ID,
      email: 'heath.marcom@yahoo.com',
      toastEmployeeGuid: 'd8ea20c8-8aa2-447f-bb2f-18b76033e60f',
    },
  },
  {
    key: RAFAEL_OFFBOARD_KEY,
    label: 'Rafael Martinez',
    match: {
      id: RAFAEL_USER_ID,
    },
  },
  {
    key: GABRIELA_OFFBOARD_KEY,
    label: 'Gabriela Toledo',
    match: {
      name: 'Gabriela Toledo',
    },
  },
  {
    key: AUBREY_OFFBOARD_KEY,
    label: 'Aubrey Balser',
    match: {
      id: AUBREY_USER_ID,
    },
  },
  {
    key: ALEXIS_OFFBOARD_KEY,
    label: 'Alexis Oettel',
    match: {
      id: ALEXIS_USER_ID,
    },
  },
];

/** v1's email match must not run, even if a caller still holds that marker key. */
export function isRunnableOffboardTarget(target: OffboardTarget): boolean {
  return target.key !== RETIRED_RAFAEL_OFFBOARD_KEY;
}

export function offboardedUser(user: User, at: string): User {
  return { ...user, active: false, role: UserRole.TRAINEE, offboarded: true, offboardedAt: at };
}

export function needsOffboard(user: User | undefined): boolean {
  return !!user && (
    user.active !== false
    || user.role === UserRole.ADMIN
    || !user.offboarded
    || !user.offboardedAt
  );
}

function normalizeEmail(email: string | undefined): string {
  return (email || '').trim().toLowerCase();
}

function normalizeGuid(guid: string | undefined): string {
  return (guid || '').trim().toLowerCase();
}

/** Exact full name: trim, collapse whitespace, case-insensitive. Not a substring. */
export function normalizeOffboardName(name: string | undefined): string {
  return (name || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function uniqueUser(hits: User[]): User | undefined {
  const byId = new Map<string, User>();
  for (const user of hits) {
    if (!user?.id) return undefined;
    byId.set(user.id, user);
  }
  if (byId.size !== 1) return undefined;
  const found = [...byId.values()][0];
  if (isProtectedOwner(found)) return undefined;
  return found;
}

export function findUserForOffboard(users: readonly User[], target: OffboardTarget): User | undefined {
  if (!isRunnableOffboardTarget(target)) return undefined;
  const list = Array.isArray(users) ? users : [];
  const id = (target.match.id || '').trim();
  const email = normalizeEmail(target.match.email);
  const guid = normalizeGuid(target.match.toastEmployeeGuid);
  const name = normalizeOffboardName(target.match.name);

  if (id) {
    return uniqueUser(list.filter(user => !!user && user.id === id));
  }

  if (email || guid) {
    const hits = list.filter(user => {
      if (!user) return false;
      if (email && normalizeEmail(user.email) === email) return true;
      if (guid && normalizeGuid(user.toastEmployeeGuid) === guid) return true;
      return false;
    });
    return uniqueUser(hits);
  }

  if (!name) return undefined;
  const hits = list.filter(user => !!user && normalizeOffboardName(user.name) === name);
  return uniqueUser(hits);
}

/** Users who still need the offboard write. Matching rules are findUserForOffboard. */
export function planOffboard(
  users: readonly User[],
  targets: readonly OffboardTarget[] = OFFBOARD_TARGETS,
): Array<{ target: OffboardTarget; user: User }> {
  const used = new Set<string>();
  const planned: Array<{ target: OffboardTarget; user: User }> = [];
  for (const target of targets) {
    if (!isRunnableOffboardTarget(target)) continue;
    const user = findUserForOffboard(users, target);
    if (!user || used.has(user.id) || !needsOffboard(user)) continue;
    used.add(user.id);
    planned.push({ target, user });
  }
  return planned;
}
