/**
 * Plan a Firebase Auth import from the existing user records.
 *
 * Stored passwords look like `$sha256$<salt_hex>$<hash_hex>` where
 * hash = SHA-256(salt_bytes || utf8(password)) and the salt is 16 raw bytes.
 * Firebase Auth's SHA256 importer uses that same construction when rounds = 1
 * (salt is prepended once; extra rounds re-hash the digest only).
 * Plaintext leftovers cannot be imported; those accounts use the first-login
 * provision endpoint, which creates the Auth user from the password the
 * staff member just typed after the legacy check succeeds.
 */

import { UserRole } from '../types.js';
import { isHashed } from './passwordUtils.js';

export const AUTH_HASH_ALGORITHM = 'SHA256';
export const AUTH_HASH_ROUNDS = 1;
export const HASH_PREFIX = '$sha256$';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export interface AuthSourceUser {
  id?: string;
  name?: string;
  email?: string;
  password?: string;
  role?: string;
  storeId?: string;
  active?: boolean;
  orgId?: string;
}

export type AuthImportAction = 'import-sha256' | 'first-login' | 'skip';

export interface AuthImportRow {
  email: string;
  uid: string;
  userId: string;
  name: string;
  role: string;
  storeId: string;
  orgId: string;
  disabled: boolean;
  action: AuthImportAction;
  reason: string;
  /** Present only for import-sha256. Callers must not print this. */
  passwordHashHex?: string;
  passwordSaltHex?: string;
}

export interface AuthImportPlan {
  rows: AuthImportRow[];
  summary: {
    total: number;
    importSha256: number;
    firstLogin: number;
    skip: number;
    disabled: number;
    duplicateEmails: number;
    plaintext: number;
    missingPassword: number;
  };
}

export interface ParsedSha256Password {
  saltHex: string;
  hashHex: string;
}

export function parseSha256Password(stored: string): ParsedSha256Password | null {
  if (!stored || !stored.startsWith(HASH_PREFIX)) return null;
  const parts = stored.split('$');
  // ['', 'sha256', saltHex, hashHex]
  if (parts.length !== 4 || parts[1] !== 'sha256') return null;
  const saltHex = parts[2];
  const hashHex = parts[3];
  if (!/^[0-9a-f]+$/i.test(saltHex) || saltHex.length !== 32) return null;
  if (!/^[0-9a-f]+$/i.test(hashHex) || hashHex.length !== 64) return null;
  return { saltHex: saltHex.toLowerCase(), hashHex: hashHex.toLowerCase() };
}

export function claimsForUser(user: AuthSourceUser, orgId: string) {
  const role = Object.values(UserRole).includes(user.role as UserRole)
    ? (user.role as string)
    : UserRole.TRAINEE;
  return {
    role,
    storeId: (user.storeId || '').trim(),
    userId: (user.id || '').trim(),
    orgId: (user.orgId || orgId || 'org-boundaries').trim(),
  };
}

/**
 * Production keeps a separate organizations/org-boundaries/data/userPasswords
 * document. Join it onto the users array before planning an import.
 * Accepts an array of { id|email, password } or a map of email/id -> hash.
 * A password from that doc wins when both exist, because the array copy can
 * be stale. Users with no password in either place stay on first-login.
 */
export function attachUserPasswords(users: AuthSourceUser[], passwordDoc: unknown): AuthSourceUser[] {
  const byEmail = new Map<string, string>();
  const byId = new Map<string, string>();
  const absorb = (row: unknown) => {
    if (!row || typeof row !== 'object') return;
    const record = row as Record<string, unknown>;
    const password = typeof record.password === 'string' ? record.password
      : typeof record.hash === 'string' ? record.hash
      : '';
    if (!password) return;
    if (typeof record.email === 'string' && record.email.trim()) byEmail.set(record.email.trim().toLowerCase(), password);
    if (typeof record.id === 'string' && record.id.trim()) byId.set(record.id.trim(), password);
    if (typeof record.userId === 'string' && record.userId.trim()) byId.set(record.userId.trim(), password);
  };
  const source = passwordDoc && typeof passwordDoc === 'object' && 'data' in (passwordDoc as object)
    ? (passwordDoc as { data: unknown }).data
    : passwordDoc;
  if (Array.isArray(source)) source.forEach(absorb);
  else if (source && typeof source === 'object') {
    for (const [key, value] of Object.entries(source as Record<string, unknown>)) {
      if (typeof value === 'string') {
        if (key.includes('@')) byEmail.set(key.toLowerCase(), value);
        else byId.set(key, value);
      } else absorb({ ...(typeof value === 'object' && value ? value : {}), id: key, email: key });
    }
  }
  return (users || []).map(user => {
    const fromDoc = (user.email && byEmail.get(user.email.trim().toLowerCase()))
      || (user.id && byId.get(user.id))
      || '';
    if (!fromDoc) return user;
    return { ...user, password: fromDoc };
  });
}

export function planAuthImport(users: AuthSourceUser[], orgId = 'org-boundaries'): AuthImportPlan {
  const seen = new Map<string, number>();
  const rows: AuthImportRow[] = [];
  let duplicateEmails = 0;
  let plaintext = 0;
  let missingPassword = 0;

  for (const user of users || []) {
    const email = (user.email || '').trim().toLowerCase();
    const uid = (user.id || '').trim();
    const base = {
      email,
      uid,
      userId: uid,
      name: (user.name || '').trim(),
      role: claimsForUser(user, orgId).role,
      storeId: (user.storeId || '').trim(),
      orgId: claimsForUser(user, orgId).orgId,
      disabled: user.active === false,
    };

    if (!email || !EMAIL_RE.test(email)) {
      rows.push({ ...base, action: 'skip', reason: 'missing or invalid email' });
      continue;
    }
    if (!uid || !UID_RE.test(uid)) {
      rows.push({ ...base, action: 'skip', reason: 'user id is not a valid Firebase uid' });
      continue;
    }
    const prior = seen.get(email) || 0;
    seen.set(email, prior + 1);
    if (prior > 0) {
      duplicateEmails++;
      rows.push({ ...base, action: 'skip', reason: 'duplicate email — not imported' });
      continue;
    }
    if (!user.password) {
      missingPassword++;
      rows.push({ ...base, action: 'first-login', reason: 'no stored password — first successful legacy login will create Auth' });
      continue;
    }
    if (!isHashed(user.password)) {
      plaintext++;
      rows.push({ ...base, action: 'first-login', reason: 'plaintext password cannot be imported; first login will create Auth' });
      continue;
    }
    const parsed = parseSha256Password(user.password);
    if (!parsed) {
      rows.push({ ...base, action: 'first-login', reason: 'hash format is not $sha256$salt$hash — first login will create Auth' });
      continue;
    }
    rows.push({
      ...base,
      action: 'import-sha256',
      reason: `import SHA256 rounds=${AUTH_HASH_ROUNDS} (salt prepended)`,
      passwordHashHex: parsed.hashHex,
      passwordSaltHex: parsed.saltHex,
    });
  }

  const summary = {
    total: rows.length,
    importSha256: rows.filter(r => r.action === 'import-sha256').length,
    firstLogin: rows.filter(r => r.action === 'first-login').length,
    skip: rows.filter(r => r.action === 'skip').length,
    disabled: rows.filter(r => r.disabled && r.action !== 'skip').length,
    duplicateEmails,
    plaintext,
    missingPassword,
  };
  return { rows, summary };
}

/** Public report: never includes hash or salt bytes. */
export function publicAuthImportReport(plan: AuthImportPlan) {
  return {
    algorithm: AUTH_HASH_ALGORITHM,
    rounds: AUTH_HASH_ROUNDS,
    construction: 'SHA-256(salt_bytes || utf8(password)), salt 16 bytes, one round',
    summary: plan.summary,
    rows: plan.rows.map(({ passwordHashHex: _h, passwordSaltHex: _s, ...rest }) => rest),
  };
}
