
// No imports needed - Firebase is loaded globally via CDN script tags in index.html
import { User, UserProgress, ChecklistSubmission, ChecklistTemplate, TrainingModule, ManualSection, Recipe, CashDeposit, GoogleReviewsData, Organization, Store, AttributedOrder, ArchivedLeaderboard, AuditFeedback, InventoryItem, InventoryCount, WarehouseItem, WarehouseTransaction, Food86Event, FoodClosingWasteEntry, PerformanceReview, TeamPerformanceReview } from '../types';
import { isHashed } from '../utils/passwordUtils';
import { applyFoodCloseTemplatePatch, patchFoodCloseManualSections } from '../data/foodCloseTasks';
import { appendTacoReheatToManual } from '../data/tacoReheatManual';
import {
  decideProsperMidshiftRematch,
  PROSPER_MIDSHIFT_REMATCH_KEY,
  STORE_ELM,
} from '../utils/midshiftTemplateRematch';
import {
  applyProsperPhotoRestore,
  PROSPER_PHOTO_RESTORE_KEY,
} from '../utils/prosperPhotoRestore';
import { applyMigratedUrls, entryHasInlineData, extFromDataUrl, FSDOC_MAX_CHARS, FSDOC_PREFIX, fsDocIdFromRef, isDataUrl, isFsDocRef, progressFileDocId, PROGRESS_INLINE_MIGRATION_KEY, safeSegment } from '../utils/progressUploads';
import { mergeRestoredSubmissions, SUBMISSIONS_MAX_BYTES, SUBMISSIONS_RESTORE_COUNT, SUBMISSIONS_RESTORE_KEY, SUBMISSIONS_RESTORE_URL } from '../utils/submissionsRestore';
import { findUserForOffboard, isRunnableOffboardTarget, needsOffboard, OFFBOARD_TARGETS, offboardedUser } from '../utils/userOffboard';
import { currentReviewPeriod, prunePerformanceReviews, upsertPerformanceReview } from '../utils/performanceReviews';
import { appendFallAvailableFlavors } from '../utils/fallMenuRematch';
import { appendDec31DrinksToCurriculum, appendDec31DrinksToManual, appendDec31Recipes } from '../utils/dec31Drinks';
import { correctWinterCurriculum, correctWinterInventory, correctWinterRecipes, remapWinterInventoryCounts } from '../utils/winterSyrupBrands';
import { applyParSheet, PAR_SHEET_DEC_2026_KEY } from '../utils/parSheetDec2026';
import { applyInventoryCatalog, INVENTORY_CATALOG_KEY } from '../utils/inventoryCatalog';
import { markNothingWasted as applyNothingWasted, removeWasteEntry, upsertWasteEntry, WasteLogDay, WasteLogEntry } from '../utils/wasteLog';
import { pruneTeamPerformanceReviews, upsertTeamPerformanceReview } from '../utils/teamPerformanceReviews';
import {
  ARCHIVE_MAX_BYTES,
  ARCHIVE_MAX_SHARDS,
  archiveDocId,
  groupRemovedByMonth,
  mergeSubmissionsById,
  parseArchivePayload,
  partitionSubmissionsForRetention,
  shardSubmissionRows,
} from '../utils/submissionArchive';
import { createKeyedSerialQueue, mergeWasteEntries } from '../utils/wasteQueue';
import { decideSubmissionsWriteBase, submissionsMatch } from '../utils/submissionWriteGuard';
import { mergeUserRecords, userDocId, USERS_ARRAY_READ_ONLY_KEY } from '../utils/userRecords';
import { applyRecordWrite, buildLogbookRecord, type LogbookRecord } from '../utils/logbookRecords';
import { keepTaskResultsForTemplate } from '../utils/logbookSubmitGuard';
import { arrayWriteFits, mergeAttributedOrders, orderDocId } from '../utils/attributedOrderRecords';

declare const firebase: any;

const firebaseConfig = {
  apiKey: "AIzaSyDbOuTQGRW2LtQUpRFHmcXj782Zp4tEKvQ",
  authDomain: "boundaries-logbook-app.firebaseapp.com",
  projectId: "boundaries-logbook-app",
  storageBucket: "boundaries-logbook-app.firebasestorage.app",
  messagingSenderId: "240460663130",
  appId: "1:240460663130:web:8976e8a967f8a101898b63"
};

// Initialize once using global firebase object
let firestore: any = null;
let storage: any = null;

if (typeof firebase !== 'undefined') {
  if (!firebase.apps.length) {
    firebase.initializeApp(firebaseConfig);
    console.log('[Firebase] Initialized app:', firebaseConfig.projectId);
  }
  firestore = firebase.firestore();

  // Initialize Storage with error handling
  try {
    storage = firebase.storage();
    console.log('[Firebase] Firestore and Storage connected');
  } catch (error) {
    console.warn('[Firebase] Storage initialization failed - photo uploads will not work:', error);
    console.log('[Firebase] Firestore connected (Storage unavailable)');
  }
} else {
  console.error('[Firebase] Firebase SDK not loaded! Check that CDN scripts are in index.html');
}

// Increment this version whenever curriculum structure or lesson properties change
// This forces Firebase to update cached curriculum data
const CURRICULUM_VERSION = 15;

// Bump when the manual or recipe defaults change and must OVERWRITE cloud
// copies (deliberate source-of-truth refresh — e.g. a new Ops Manual /
// Recipe Book release). v7 = patch live §12 / §14 / §16 food close only;
// do not overwrite the Recipe Book.
const CONTENT_DEFAULTS_VERSION = 8;

const DOC_KEYS = {
  USERS: 'users',
  PROGRESS: 'progress',
  SUBMISSIONS: 'submissions',
  TEMPLATES: 'templates',
  CURRICULUM: 'curriculum',
  CURRICULUM_VERSION: 'curriculum_version',
  MANUAL: 'manual',
  RECIPES: 'recipes',
  DEPOSITS: 'deposits',
  GOOGLE_REVIEWS: 'googleReviews',
  ATTRIBUTED_ORDERS: 'attributedOrders',
  FCM_TOKENS: 'fcmTokens',
  ARCHIVED_LEADERBOARDS: 'archivedLeaderboards',
  AI_AUDIT_FEEDBACK: 'aiAuditFeedback',
  INVENTORY_ITEMS: 'inventoryItems',
  INVENTORY_COUNTS: 'inventoryCounts',
  WAREHOUSE_ITEMS: 'warehouseItems',
  WAREHOUSE_TRANSACTIONS: 'warehouseTransactions',
  FOOD_86_EVENTS: 'food86Events',
  FOOD_CLOSING_WASTE: 'foodClosingWaste',
  WASTE_ENTRIES: 'wasteEntries',
  PERFORMANCE_REVIEWS: 'performanceReviews',
  TEAM_PERFORMANCE_REVIEWS: 'teamPerformanceReviews',
};

function removeUndefined(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(item => removeUndefined(item));
  }
  if (obj !== null && typeof obj === 'object') {
    return Object.fromEntries(
      Object.entries(obj)
        .filter(([_, value]) => value !== undefined)
        .map(([key, value]) => [key, removeUndefined(value)])
    );
  }
  return obj;
}

class CloudAPI {
  private currentOrgId: string | null = null;
  private userDocsUnsub: (() => void) | null = null;
  private userDocsLive: User[] | null = null;

  setOrg(orgId: string) {
    if (this.currentOrgId !== orgId) this.stopUserDocsListener();
    this.currentOrgId = orgId;
    console.log(`[Firestore] Organization context set to: ${orgId}`);
  }

  getOrgId(): string | null {
    return this.currentOrgId;
  }

  private getCollectionPath(): string {
    if (this.currentOrgId) {
      // Firestore doc refs need even segments: organizations/{orgId}/data/{docId} = 4 segments
      return `organizations/${this.currentOrgId}/data`;
    }
    return 'appData';
  }

  private async remoteGet<T>(docId: string, defaultValue: T): Promise<T> {
    if (!firestore) {
      console.warn(`[Firestore] remoteGet(${docId}): Firestore not available, returning default`);
      return defaultValue;
    }
    const collectionPath = this.getCollectionPath();

    // NOTE: The legacy appData fallback was removed deliberately. It served a
    // months-stale pre-migration snapshot whenever the org-path read flaked,
    // which then got written back by read-modify-write callers (syncUser,
    // pushProgress, recipe merge) — resurrecting deleted users, reverting
    // passwords/roles, and wiping progress. The org path is the sole source
    // of truth; transient empty reads are handled by populated-markers at the
    // call sites, which refuse destructive writes.

    try {
      const docRef = collectionPath.includes('/')
        ? firestore.doc(`${collectionPath}/${docId}`)
        : firestore.collection(collectionPath).doc(docId);
      const snap = await docRef.get();

      if (!snap.exists) {
        console.log(`[Firestore] remoteGet(${collectionPath}/${docId}): Document doesn't exist, returning default`);
        return defaultValue;
      }

      const data = snap.data();
      const result = data && data.data ? data.data : null;

      if (result === null || (Array.isArray(result) && result.length === 0)) {
        console.log(`[Firestore] remoteGet(${collectionPath}/${docId}): Empty, returning default`);
        return defaultValue;
      }

      console.log(`[Firestore] remoteGet(${collectionPath}/${docId}): Retrieved ${Array.isArray(result) ? result.length + ' items' : 'data'}`);
      return result;
    } catch (error) {
      console.error(`[Firestore] remoteGet(${collectionPath}/${docId}): Error:`, error);
      return defaultValue;
    }
  }

  /** Distinguish a missing doc from a failed read. Archive merges must not treat an error as empty. */
  private async remoteGetStrict<T>(docId: string, opts?: { server?: boolean }): Promise<
    | { ok: true; missing: true; data: null }
    | { ok: true; missing: false; data: T | null }
    | { ok: false }
  > {
    if (!firestore) return { ok: false };
    const collectionPath = this.getCollectionPath();
    try {
      const docRef = collectionPath.includes('/')
        ? firestore.doc(`${collectionPath}/${docId}`)
        : firestore.collection(collectionPath).doc(docId);
      // server: never answer a write-path read from the offline cache.
      const snap = await (opts?.server ? docRef.get({ source: 'server' }) : docRef.get());
      if (!snap.exists) return { ok: true, missing: true, data: null };
      const raw = snap.data();
      const data = raw && Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : null;
      return { ok: true, missing: false, data };
    } catch (error) {
      console.error(`[Firestore] remoteGetStrict(${collectionPath}/${docId}) failed:`, error);
      return { ok: false };
    }
  }

  private async remoteSet<T>(docId: string, data: T): Promise<boolean> {
    const collectionPath = this.getCollectionPath();
    const path = `${collectionPath}/${docId}`;
    console.log(`[Firestore] remoteSet START: ${path}`);

    if (!firestore) {
      console.error(`[Firestore] remoteSet(${path}): FAILED - Firestore not initialized!`);
      return false;
    }

    if (data === undefined || data === null) {
      console.warn(`[Firestore] remoteSet(${path}): SKIPPED - data is null/undefined`);
      return false;
    }

    try {
      const cleanedData = removeUndefined(data);

      // Estimate document size to warn about Firestore 1MB limit
      const jsonStr = JSON.stringify(cleanedData);
      const jsonSize = jsonStr.length;
      const estimatedDocSize = Math.round(jsonSize / 1024);

      console.log(`[Firestore] remoteSet(${path}): Attempting write, size ~${estimatedDocSize}KB, items: ${Array.isArray(cleanedData) ? cleanedData.length : 'N/A'}`);

      if (jsonSize > 1000000) {
        console.error(`[Firestore] remoteSet(${path}): BLOCKED - Document size ${estimatedDocSize}KB exceeds 1MB limit!`);
        return false;
      }

      if (jsonSize > 900000) {
        console.warn(`[Firestore] remoteSet(${path}): WARNING - Document size ${estimatedDocSize}KB is dangerously close to 1MB limit`);
      }

      const docRef = collectionPath.includes('/')
        ? firestore.doc(`${collectionPath}/${docId}`)
        : firestore.collection(collectionPath).doc(docId);
      console.log(`[Firestore] remoteSet(${path}): Calling set()...`);

      await docRef.set({
        data: cleanedData,
        lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: false });

      console.log(`[Firestore] remoteSet(${path}): SUCCESS - Saved ${Array.isArray(cleanedData) ? cleanedData.length + ' items' : 'data'} (~${estimatedDocSize}KB)`);
      return true;

    } catch (error: any) {
      console.error(`[Firestore] remoteSet(${path}): FAILED with error:`, error);
      console.error(`[Firestore] Error code: ${error?.code}`);
      console.error(`[Firestore] Error message: ${error?.message}`);

      if (error?.code === 'permission-denied') {
        console.error(`[Firestore] PERMISSION DENIED - Check Firestore security rules in Firebase Console`);
      } else if (error?.code === 'resource-exhausted' || error?.message?.includes('exceeds the maximum')) {
        console.error(`[Firestore] DOCUMENT TOO LARGE - Compress images or use Firebase Storage`);
      } else if (error?.code === 'unavailable') {
        console.error(`[Firestore] SERVICE UNAVAILABLE - Check internet connection`);
      }

      return false;
    }
  }

  // ── Organization CRUD ──

  async fetchOrg(orgId: string): Promise<Organization | null> {
    if (!firestore) return null;
    try {
      const docRef = firestore.doc(`organizations/${orgId}/config/main`);
      const snap = await docRef.get();
      if (!snap.exists) return null;
      const data = snap.data();
      return data?.data || null;
    } catch (error) {
      console.error(`[Firestore] fetchOrg(${orgId}): Error:`, error);
      return null;
    }
  }

  async saveOrg(org: Organization): Promise<boolean> {
    if (!firestore) return false;
    try {
      const cleaned = removeUndefined(org);
      const docRef = firestore.doc(`organizations/${org.id}/config/main`);
      await docRef.set({
        data: cleaned,
        lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
      }, { merge: false });
      console.log(`[Firestore] saveOrg(${org.id}): SUCCESS`);
      return true;
    } catch (error) {
      console.error(`[Firestore] saveOrg(${org.id}): Error:`, error);
      return false;
    }
  }

  async createOrg(org: Organization): Promise<boolean> {
    return this.saveOrg(org);
  }

  async migrateToOrg(orgId: string): Promise<boolean> {
    if (!firestore) return false;

    // HARD SAFETY GUARD: this function wholesale-copies the frozen legacy
    // appData snapshot over the org's live data. Running it against an org
    // that already has users REVERTS the entire user base and training
    // progress to that ancient snapshot (the 2026-08-03 lockout incident).
    // It may only ever run against a truly empty org.
    try {
      const existingUsers = await firestore.doc(`organizations/${orgId}/data/users`).get();
      if (existingUsers.exists) {
        console.error(`[Firestore] migrateToOrg(${orgId}): REFUSED — org already has a users document. Migration would destroy live data.`);
        return false;
      }
    } catch (e) {
      // If we can't even verify, refuse — never migrate blind.
      console.error(`[Firestore] migrateToOrg(${orgId}): REFUSED — could not verify org state:`, e);
      return false;
    }

    console.log(`[Firestore] migrateToOrg(${orgId}): Starting migration from appData...`);

    try {
      // Copy each document from appData to organizations/{orgId}/data/{docKey}
      // Uses the correct 4-segment path (collection/doc/collection/doc)
      const docKeys = Object.values(DOC_KEYS);
      for (const docKey of docKeys) {
        const sourceRef = firestore.collection('appData').doc(docKey);
        const snap = await sourceRef.get();
        if (snap.exists) {
          const data = snap.data();
          const targetRef = firestore.doc(`organizations/${orgId}/data/${docKey}`);
          await targetRef.set(data);
          console.log(`[Firestore] migrateToOrg: Copied appData/${docKey} → organizations/${orgId}/data/${docKey}`);
        }
      }

      // Update all users with orgId
      const usersRef = firestore.collection('appData').doc('users');
      const usersSnap = await usersRef.get();
      if (usersSnap.exists) {
        const usersData = usersSnap.data();
        if (usersData?.data && Array.isArray(usersData.data)) {
          const updatedUsers = usersData.data.map((u: User) => ({ ...u, orgId }));
          // Save to org data path
          await firestore.doc(`organizations/${orgId}/data/users`).set({
            data: updatedUsers,
            lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
          });
          // Also update appData
          await usersRef.set({
            data: updatedUsers,
            lastUpdated: firebase.firestore.FieldValue.serverTimestamp()
          });
          console.log(`[Firestore] migrateToOrg: Updated ${updatedUsers.length} users with orgId=${orgId}`);
        }
      }

      console.log(`[Firestore] migrateToOrg(${orgId}): Migration complete`);
      return true;
    } catch (error) {
      console.error(`[Firestore] migrateToOrg(${orgId}): Error:`, error);
      return false;
    }
  }

  async seedOrgData(orgId: string, pack: {
    curriculum: TrainingModule[];
    templates: ChecklistTemplate[];
    recipes: Recipe[];
    manual: ManualSection[];
  }): Promise<void> {
    const previousOrg = this.currentOrgId;
    this.setOrg(orgId);

    try {
      console.log(`[Firestore] seedOrgData(${orgId}): Seeding ${pack.curriculum.length} modules, ${pack.templates.length} templates, ${pack.recipes.length} recipes, ${pack.manual.length} manual sections`);

      await Promise.all([
        this.remoteSet(DOC_KEYS.CURRICULUM, pack.curriculum),
        this.remoteSet(DOC_KEYS.TEMPLATES, pack.templates),
        this.remoteSet(DOC_KEYS.RECIPES, pack.recipes),
        this.remoteSet(DOC_KEYS.MANUAL, pack.manual),
        this.remoteSet(DOC_KEYS.SUBMISSIONS, []),
        this.remoteSet(DOC_KEYS.PROGRESS, []),
        this.remoteSet(DOC_KEYS.CURRICULUM_VERSION, CURRICULUM_VERSION),
        this.remoteSet('content_version', CONTENT_DEFAULTS_VERSION),
      ]);

      console.log(`[Firestore] seedOrgData(${orgId}): Seeding complete`);
    } catch (error) {
      console.error(`[Firestore] seedOrgData(${orgId}): Error:`, error);
      throw error;
    } finally {
      // Restore previous org context if it was different
      if (previousOrg && previousOrg !== orgId) {
        this.setOrg(previousOrg);
      }
    }
  }

  async fetchAllOrgs(): Promise<Organization[]> {
    if (!firestore) return [];
    try {
      // We need to scan organizations collection - each org has a config/main sub-doc
      // For now, we look for known orgs. In future, maintain an index.
      const orgs: Organization[] = [];
      const boundariesOrg = await this.fetchOrg('org-boundaries');
      if (boundariesOrg) orgs.push(boundariesOrg);
      return orgs;
    } catch (error) {
      console.error('[Firestore] fetchAllOrgs: Error:', error);
      return [];
    }
  }

  private stopUserDocsListener() {
    if (this.userDocsUnsub) this.userDocsUnsub();
    this.userDocsUnsub = null;
    this.userDocsLive = null;
  }

  /**
   * One snapshot of users/{userId}, then incremental updates. Avoids reading
   * every user doc on the 30-second heartbeat. A listener error leaves the
   * array as the fallback.
   */
  private ensureUserDocsListener() {
    if (this.userDocsUnsub || !firestore || !this.currentOrgId) return;
    const path = `organizations/${this.currentOrgId}/users`;
    try {
      const unsub = firestore.collection(path).onSnapshot((snap: any) => {
        const users: User[] = [];
        snap.forEach((docSnap: any) => {
          const raw = docSnap.data() || {};
          const user = raw.email ? raw : raw.data;
          if (user?.email && user?.id) users.push(user as User);
        });
        this.userDocsLive = users;
      }, (error: any) => {
        console.warn('[Firestore] user doc listener failed; array remains the fallback', error?.code || error);
        try { unsub(); } catch { /* already stopped */ }
        this.userDocsUnsub = null;
        this.userDocsLive = null;
      });
      this.userDocsUnsub = unsub;
    } catch (error) {
      console.warn('[Firestore] user doc listener not started', error);
    }
  }

  private currentUserDocs(): User[] {
    this.ensureUserDocsListener();
    return this.userDocsLive || [];
  }

  private async usersArrayIsReadOnly(): Promise<boolean> {
    const marker = await this.remoteGet<{ readOnly?: boolean }>(USERS_ARRAY_READ_ONLY_KEY, { readOnly: false });
    return marker?.readOnly === true;
  }

  private async writeUserDoc(user: User): Promise<void> {
    if (!firestore || !this.currentOrgId) return;
    const id = userDocId(user.id);
    if (!id) {
      console.error('[Firestore] writeUserDoc refused an unsafe id');
      return;
    }
    try {
      const payload = removeUndefined({ ...user, id, updatedAt: new Date().toISOString() });
      await firestore.doc(`organizations/${this.currentOrgId}/users/${id}`).set(payload);
      const nextDocs = (this.userDocsLive || []).filter(u => u.id !== id);
      nextDocs.push(payload as User);
      this.userDocsLive = nextDocs;
    } catch (error) {
      console.warn('[Firestore] user doc write failed; the array copy is still updated unless it is read-only', error);
    }
  }

  async fetchUsers(defaults: User[]): Promise<User[]> {
    console.log('[Firestore] fetchUsers: Loading users...');
    const persistedUsers = await this.remoteGet(DOC_KEYS.USERS, [] as User[]);
    const docUsers = this.currentUserDocs();
    const mergedUsers = mergeUserRecords(persistedUsers, docUsers);
    console.log(`[Firestore] fetchUsers: array ${persistedUsers.length}, docs ${docUsers.length}, merged ${mergedUsers.length}`);

    // Cloud users are the source of truth — start with them. User docs win.
    const userMap = new Map<string, User>();
    mergedUsers.forEach(u => userMap.set(u.email.toLowerCase(), u));

    // Legacy appData migration merge — runs EXACTLY ONCE (marker-guarded) and
    // only against a non-empty org read. Re-running it on flaky reads kept
    // resurrecting a months-stale user snapshot: deleted accounts reappeared,
    // and users created after the snapshot (e.g. re-added staff) were dropped
    // when the merged list was persisted back.
    const APPDATA_MERGED_KEY = 'appDataUsersMerged';
    if (this.currentOrgId && firestore && persistedUsers.length > 0) {
      try {
        const mergedMarker = await this.remoteGet<{ done: boolean }>(APPDATA_MERGED_KEY, { done: false });
        if (!mergedMarker.done) {
          const fallbackRef = firestore.collection('appData').doc(DOC_KEYS.USERS);
          const fallbackSnap = await fallbackRef.get();
          if (fallbackSnap.exists) {
            const fallbackData = fallbackSnap.data();
            const appDataUsers: User[] = fallbackData?.data || [];
            let merged = 0;
            appDataUsers.forEach(u => {
              const email = u.email.toLowerCase();
              if (!userMap.has(email)) {
                userMap.set(email, u);
                merged++;
              }
            });
            if (merged > 0) {
              console.log(`[Firestore] fetchUsers: One-time merge of ${merged} legacy appData users`);
              const mergedList = Array.from(userMap.values());
              await this.remoteSet(DOC_KEYS.USERS, mergedList);
            }
          }
          await this.remoteSet(APPDATA_MERGED_KEY, { done: true, at: new Date().toISOString() });
        }
      } catch (e) {
        console.warn('[Firestore] fetchUsers: legacy appData merge failed:', e);
      }
    }

    // Add any missing default users IN MEMORY ONLY — never write defaults back
    // to Firestore. Writing defaults back can destroy hashed passwords and
    // non-default users when a transient read failure returns an empty list.
    // Default users get persisted properly when they first log in (via syncUser).
    //
    // IMPORTANT: If a cloud user already exists for a given email, the cloud
    // version is ALWAYS preferred. A default must never overwrite cloud data
    // (especially passwords).
    defaults.forEach(def => {
      const email = def.email.toLowerCase();
      if (!userMap.has(email)) {
        console.log('[Firestore] fetchUsers: Adding missing default user (in-memory only):', def.email);
        userMap.set(email, def);
      }
    });

    const result = Array.from(userMap.values());
    console.log('[Firestore] fetchUsers: Final merged users:', result.length);
    return result;
  }

  async syncUser(user: User, options?: { changePassword?: boolean }): Promise<User[]> {
    let currentUsers = await this.remoteGet(DOC_KEYS.USERS, [] as User[]);

    // Safety: if read returned empty, retry once. A transient read failure
    // returning [] would cause us to write ONLY this user, destroying everyone else.
    if (currentUsers.length === 0) {
      console.warn('[Firestore] syncUser: First read returned 0 users, retrying...');
      await new Promise(r => setTimeout(r, 500));
      currentUsers = await this.remoteGet(DOC_KEYS.USERS, [] as User[]);
      if (currentUsers.length === 0) {
        console.warn('[Firestore] syncUser: Retry also returned 0 users');
      } else {
        console.log(`[Firestore] syncUser: Retry succeeded, got ${currentUsers.length} users`);
      }
    }

    // DATA LOSS PREVENTION: if reads keep returning empty but we have a marker
    // saying users were previously populated, this is a transient read failure —
    // NOT a fresh deployment. Refuse to write, or we'll wipe every user except
    // this one. That's how Heath and others were disappearing.
    const USERS_POPULATED_KEY = 'usersPopulated';
    const usersPopulated = await this.remoteGet<{ populated: boolean }>(USERS_POPULATED_KEY, { populated: false });
    if (currentUsers.length === 0 && usersPopulated.populated) {
      const msg = `syncUser REFUSED: users read empty but marker set — refusing to write and wipe other users. Retry later.`;
      console.error(`[Firestore] ${msg}`);
      throw new Error('User database temporarily unavailable. Please try again in a moment.');
    }

    // First successful non-empty read seals the marker.
    if (currentUsers.length > 0 && !usersPopulated.populated) {
      this.remoteSet(USERS_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }

    const userMap = new Map<string, User>();
    currentUsers.forEach(u => userMap.set(u.email.toLowerCase(), u));

    const existing = userMap.get(user.email.toLowerCase());

    // Backstop against silent identity collisions: if a different user record
    // (different id) already occupies this email, refuse to overwrite. Callers
    // that intend to update an existing user must pass that user's id; callers
    // that intend to link external accounts (e.g. Toast sync) must look up the
    // existing record by email first and update it, not create a new one.
    if (existing && existing.id && user.id && existing.id !== user.id) {
      const msg = `syncUser refused: incoming id ${user.id} would overwrite existing user ${existing.id} at ${user.email}`;
      console.error(`[Firestore] ${msg}`);
      throw new Error(`A different account already exists at ${user.email}. Update the existing record instead of creating a new one.`);
    }

    // Password preservation: callers updating non-credential fields (home store,
    // active flag, name/role/storeId) carry a stale in-memory password hash that
    // can silently clobber a recently-reset password. Preserve the cloud password
    // by default; require explicit { changePassword: true } to write a new hash.
    if (existing?.password && isHashed(existing.password)) {
      const changePassword = options?.changePassword === true;
      const incomingIsHashed = !!user.password && isHashed(user.password);

      if (!changePassword) {
        user = { ...user, password: existing.password };
      } else if (!incomingIsHashed) {
        console.warn(`[Firestore] syncUser: BLOCKED non-hashed password write for ${user.email} — keeping hashed version`);
        user = { ...user, password: existing.password };
      }
    }

    userMap.set(user.email.toLowerCase(), user);
    const next = Array.from(userMap.values());
    const readOnly = await this.usersArrayIsReadOnly();
    if (readOnly) {
      console.log('[Firestore] syncUser: users array is read-only; writing the user doc only');
    } else {
      await this.remoteSet(DOC_KEYS.USERS, next);
    }
    await this.writeUserDoc(user);
    return next;
  }

  async fetchSubmissions(): Promise<ChecklistSubmission[]> {
    return this.remoteGet(DOC_KEYS.SUBMISSIONS, []);
  }

  async pushFullSubmissionsRegistry(submissions: ChecklistSubmission[]): Promise<void> {
    await this.remoteSet(DOC_KEYS.SUBMISSIONS, submissions);
  }

  /**
   * Remove ONE submission by id using a fresh guarded read. Never writes the
   * caller's local list (which can be empty/stale after a failed sync and
   * would wipe every store's logbook).
   */
  async deleteSubmission(id: string): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const all = await this.fetchSubmissionsForWrite();
      if (all === null || all.length === 0) {
        console.error('[DB] deleteSubmission REFUSED: empty submissions read');
        return false;
      }
      const next = all.filter(s => s.id !== id);
      if (next.length === all.length) return true;
      if (next.length < all.length - 1) return false;
      const committed = await this.commitSubmissionsIfUnchanged(all, next);
      if (committed === 'ok') return true;
      if (committed === 'conflict' && attempt === 0) continue;
      return false;
    }
    return false;
  }

  /**
   * Upload photo to Firebase Storage and return download URL
   * @param dataUrl - Base64 data URL from canvas
   * @param storagePath - Full storage path (e.g., "photos/store123/2026-01-26/sub-123/task-1.jpg")
   * @returns Download URL from Firebase Storage
   */
  async uploadPhoto(dataUrl: string, storagePath: string): Promise<string> {
    if (!storage) {
      throw new Error('Firebase Storage not initialized');
    }

    try {
      // Convert data URL to blob
      const response = await fetch(dataUrl);
      const blob = await response.blob();

      console.log(`[Storage] Uploading photo: ${storagePath}, size: ${Math.round(blob.size / 1024)}KB`);

      // Upload to Firebase Storage
      const storageRef = storage.ref(storagePath);
      const snapshot = await storageRef.put(blob);

      // Get download URL
      const downloadUrl = await snapshot.ref.getDownloadURL();
      console.log(`[Storage] Upload successful: ${downloadUrl.substring(0, 60)}...`);
      const queue = await import('../services/uploadQueue');
      await queue.forgetUploaded(storagePath);

      return downloadUrl;
    } catch (error: any) {
      console.error('[Storage] Upload failed:', error);
      try {
        const queue = await import('../services/uploadQueue');
        await queue.rememberFailedUpload({
          storagePath,
          dataUrl,
          error: error?.message || 'upload failed',
        });
      } catch (queueError) {
        console.error('[Storage] Could not keep the failed upload on this device', queueError);
      }
      throw new Error(`Photo upload failed: ${error.message}`);
    }
  }

  /**
   * Strip inline base64 photo data from a submission to reduce document size.
   * Preserves base64 if it's the only copy (no Firebase Storage URL available).
   */
  private stripBase64Photos(submission: ChecklistSubmission, preserveCurrent = false): ChecklistSubmission {
    const isBase64 = (url?: string) => url?.startsWith('data:image/');
    const hadBase64 = submission.taskResults.some(
      r => isBase64(r.photoUrl) || r.photoUrls?.some(isBase64)
    );
    if (!hadBase64) return submission;

    // If preserving current submission, keep base64 photos that have no HTTPS backup
    if (preserveCurrent) {
      console.log(`[DB] stripBase64Photos: Preserving base64 photos for current submission ${submission.id}`);
      return submission;
    }

    const strippedCount = submission.taskResults.reduce((count, r) => {
      const base64InUrls = r.photoUrls?.filter(isBase64).length || 0;
      return count + (isBase64(r.photoUrl) ? 1 : 0) + base64InUrls;
    }, 0);
    if (strippedCount > 0) {
      console.log(`[DB] stripBase64Photos: Stripping ${strippedCount} base64 photo(s) from old submission ${submission.id}`);
    }

    return {
      ...submission,
      taskResults: submission.taskResults.map(r => ({
        ...r,
        photoUrl: isBase64(r.photoUrl) ? undefined : r.photoUrl,
        photoUrls: r.photoUrls?.filter(url => !isBase64(url)),
      })),
    };
  }

  /**
   * Read one month of submission archives. A failed read is not an empty month:
   * callers must refuse to overwrite when ok is false.
   */
  private async readArchiveMonth(month: string): Promise<{ ok: true; rows: ChecklistSubmission[] } | { ok: false }> {
    const first = await this.remoteGetStrict<unknown>(archiveDocId(month, 1));
    if (!first.ok) return { ok: false };
    if (first.missing) return { ok: true, rows: [] };

    const parsed = parseArchivePayload(first.data);
    if (!parsed.recognized) {
      console.error(`[DB] archiveSubmissions: unrecognized shape for ${month}`);
      return { ok: false };
    }

    const rows = [...parsed.rows] as ChecklistSubmission[];
    for (let shard = 2; shard <= parsed.shardCount; shard++) {
      const part = await this.remoteGetStrict<unknown>(archiveDocId(month, shard));
      if (!part.ok || part.missing) {
        console.error(`[DB] archiveSubmissions: missing shard ${archiveDocId(month, shard)}`);
        return { ok: false };
      }
      const partParsed = parseArchivePayload(part.data);
      if (!partParsed.recognized) return { ok: false };
      rows.push(...(partParsed.rows as ChecklistSubmission[]));
    }
    return { ok: true, rows };
  }

  /**
   * Merge rows that retention is about to drop into per-month archive docs.
   * Returns true only when every incoming id is readable back from the archive.
   * Does not modify the live submissions doc.
   */
  private async archiveRemovedSubmissions(removed: ChecklistSubmission[]): Promise<boolean> {
    const { byMonth } = groupRemovedByMonth(removed);
    for (const [month, incoming] of byMonth) {
      const loaded = await this.readArchiveMonth(month);
      if (!loaded.ok) return false;

      const merged = mergeSubmissionsById(loaded.rows, incoming).sort((a, b) =>
        (a.date || '').localeCompare(b.date || '') ||
        (a.submittedAt || '').localeCompare(b.submittedAt || '') ||
        a.id.localeCompare(b.id)
      );
      const shards = shardSubmissionRows(merged, ARCHIVE_MAX_BYTES);
      if (shards.length === 0 || shards.length > ARCHIVE_MAX_SHARDS) {
        console.error(`[DB] archiveSubmissions: ${month} produced ${shards.length} shards; refusing`);
        return false;
      }

      for (let shard = shards.length; shard >= 2; shard--) {
        const ok = await this.remoteSet(archiveDocId(month, shard), { rows: shards[shard - 1] });
        if (!ok) return false;
      }
      const firstOk = await this.remoteSet(archiveDocId(month, 1), {
        rows: shards[0],
        shardCount: shards.length,
      });
      if (!firstOk) return false;

      const verify = await this.readArchiveMonth(month);
      if (!verify.ok) return false;
      const ids = new Set(verify.rows.map(row => row.id));
      for (const row of incoming) {
        if (!ids.has(row.id)) {
          console.error(`[DB] archiveSubmissions: ${row.id} missing after write for ${month}`);
          return false;
        }
      }
    }
    return true;
  }

  private submissionsDocRef(): any {
    const collectionPath = this.getCollectionPath();
    const docId = DOC_KEYS.SUBMISSIONS;
    return collectionPath.includes('/')
      ? firestore.doc(`${collectionPath}/${docId}`)
      : firestore.collection(collectionPath).doc(docId);
  }

  /** Rows from a submissions snapshot. A missing doc is []. A non-array is a failure, not empty. */
  private readSubmissionRows(snap: any): { ok: true; rows: ChecklistSubmission[] } | { ok: false } {
    if (!snap || !snap.exists) return { ok: true, rows: [] };
    const raw = typeof snap.data === 'function' ? snap.data() : null;
    const data = raw && Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : null;
    if (data == null) return { ok: true, rows: [] };
    if (!Array.isArray(data)) return { ok: false };
    return { ok: true, rows: data as ChecklistSubmission[] };
  }

  /**
   * Replace the submissions doc only when the server still has `expectedBase`.
   * runTransaction fails offline and is not queued by persistence, so a drop
   * after a good read cannot replay a stale full-list set() on reconnect.
   * A concurrent edit returns 'conflict' and the caller re-reads once.
   */
  private async commitSubmissionsIfUnchanged(
    expectedBase: ChecklistSubmission[],
    next: ChecklistSubmission[],
  ): Promise<'ok' | 'conflict' | 'failed'> {
    if (!firestore) return 'failed';
    const cleaned = removeUndefined(next);
    const jsonSize = JSON.stringify(cleaned).length;
    if (jsonSize > 1000000) {
      console.error(`[Firestore] submissions commit BLOCKED - ${Math.round(jsonSize / 1024)}KB exceeds 1MB`);
      return 'failed';
    }
    const docRef = this.submissionsDocRef();
    try {
      const outcome = await firestore.runTransaction(async (tx: any): Promise<'ok' | 'conflict' | 'failed'> => {
        const snap = await tx.get(docRef);
        const fresh = this.readSubmissionRows(snap);
        if (!fresh.ok) {
          console.error('[Firestore] submissions commit refused: unexpected shape');
          return 'failed';
        }
        if (!submissionsMatch(expectedBase, fresh.rows)) {
          console.warn(`[Firestore] submissions commit conflict: read ${expectedBase.length} rows, server now has ${fresh.rows.length}`);
          return 'conflict';
        }
        tx.set(docRef, {
          data: cleaned,
          lastUpdated: firebase.firestore.FieldValue.serverTimestamp(),
        });
        return 'ok';
      });
      if (outcome === 'ok') {
        console.log(`[Firestore] submissions commit OK (${cleaned.length} rows, ~${Math.round(jsonSize / 1024)}KB)`);
      }
      return outcome;
    } catch (error) {
      console.error('[Firestore] submissions commit FAILED (no queued replace):', error);
      return 'failed';
    }
  }

  // DATA LOSS PREVENTION: pushSubmission is read-modify-write on a single
  // submissions doc. A transient empty read would make remoteSet([this])
  // wipe every store's history. Once submissions have been seen non-empty
  // (marker), an empty read retries once then refuses.
  // A FAILED read (offline/flaky tablet) is never treated as empty: both reads
  // are strict server reads; see utils/submissionWriteGuard.ts.
  private async fetchSubmissionsForWrite(): Promise<ChecklistSubmission[] | null> {
    const SUBMISSIONS_POPULATED_KEY = 'submissionsPopulated';
    const readBase = async () => {
      const [list, marker] = await Promise.all([
        this.remoteGetStrict<ChecklistSubmission[]>(DOC_KEYS.SUBMISSIONS, { server: true }),
        this.remoteGetStrict<{ populated: boolean }>(SUBMISSIONS_POPULATED_KEY, { server: true }),
      ]);
      const populated = marker.ok && !marker.missing && !!marker.data?.populated;
      return { decision: decideSubmissionsWriteBase<ChecklistSubmission>(list, marker), populated };
    };
    let read = await readBase();
    if (!read.decision.ok) {
      await new Promise(r => setTimeout(r, 500));
      read = await readBase();
    }
    const base = read.decision;
    if (!base.ok) {
      console.error(`[Firestore] submissions write REFUSED: ${(base as { reason: string }).reason}`);
      return null;
    }
    if (base.rows.length > 0 && !read.populated) {
      this.remoteSet(SUBMISSIONS_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return base.rows;
  }

  async pushSubmission(submission: ChecklistSubmission): Promise<boolean> {
    console.log(`[DB] pushSubmission START: id=${submission.id}, status=${submission.status}`);

    // Log photo info
    const photoTasks = submission.taskResults.filter(t => t.photoUrl || t.photoUrls);
    if (photoTasks.length > 0) {
      const totalPhotoCount = photoTasks.reduce((sum, t) =>
        sum + (t.photoUrls?.length || (t.photoUrl ? 1 : 0)), 0
      );
      console.log(`[DB] pushSubmission: ${totalPhotoCount} photo URLs`);
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const all = await this.fetchSubmissionsForWrite();
      if (all === null) {
        console.error('[DB] pushSubmission END: success=false (read refused)');
        return false;
      }
      console.log(`[DB] pushSubmission: Fetched ${all.length} existing submissions`);

      let existingIdx = all.findIndex(s => s.id === submission.id);
      // A stale form id must not update a different checklist or store.
      if (existingIdx > -1) {
        const existing = all[existingIdx];
        if (existing.templateId !== submission.templateId || existing.storeId !== submission.storeId) {
          console.warn(`[DB] pushSubmission: id ${submission.id} belongs to ${existing.templateId}/${existing.storeId}, not ${submission.templateId}/${submission.storeId}; saving a new row`);
          submission = { ...submission, id: `sub-${Date.now()}` };
          existingIdx = -1;
        }
      }
      const templatesForSave = await this.fetchTemplates();
      const templateForSave = templatesForSave.find(t => t.id === submission.templateId);
      const cleanResults = (results: ChecklistSubmission['taskResults']) =>
        keepTaskResultsForTemplate(results || [], templateForSave, templatesForSave);
      let next;
      if (existingIdx > -1) {
        console.log(`[DB] pushSubmission: Updating existing submission at index ${existingIdx}`);
        const existing = all[existingIdx];
        const mergedResults = [...cleanResults(existing.taskResults)];
        cleanResults(submission.taskResults).forEach(newRes => {
          const idx = mergedResults.findIndex(r => r.taskId === newRes.taskId);
          if (idx === -1) mergedResults.push(newRes);
          else if (newRes.completed || newRes.value || newRes.photoUrl || (newRes.photoUrls && newRes.photoUrls.length > 0) || newRes.comment) mergedResults[idx] = newRes;
        });
        next = all.map((s, i) => i === existingIdx ? {
          ...submission,
          taskResults: mergedResults,
          status: (existing.status !== 'DRAFT' && submission.status === 'DRAFT') ? existing.status : submission.status
        } : s);
      } else {
        console.log(`[DB] pushSubmission: Adding new submission`);
        next = [{ ...submission, taskResults: cleanResults(submission.taskResults) }, ...all];
      }

      // Strip base64 from older rows first (same as before), then split retention.
      // Rows the 90/60/30 prune would drop are archived into
      // submissionsArchive-YYYY-MM (and -p2, -p3, …) before they leave the live doc.
      // The logbook still reads only `submissions`. If the archive cannot be
      // verified, fall back to the old prune so a store can still submit.
      const stripped = next.map(s => this.stripBase64Photos(s, s.id === submission.id));
      const partitioned = partitionSubmissionsForRetention<ChecklistSubmission>(stripped, 900000, new Date());
      const { byMonth, undated } = groupRemovedByMonth<ChecklistSubmission>(partitioned.removed);
      const removed = Array.from(byMonth.values()).flat();
      let toSave = partitioned.kept;
      if (undated.length > 0) {
        console.warn(`[DB] pushSubmission: keeping ${undated.length} submissions with no YYYY-MM date in the live doc`);
        toSave = [...toSave, ...undated];
      }
      if (removed.length > 0) {
        console.log(`[DB] pushSubmission: archiving ${removed.length} submissions before prune (kept ${toSave.length})`);
        let archived = await this.archiveRemovedSubmissions(removed);
        if (!archived) {
          await new Promise(r => setTimeout(r, 400));
          archived = await this.archiveRemovedSubmissions(removed);
        }
        if (!archived) {
          console.error(`[DB] pushSubmission: archive failed for ${removed.length} submissions; pruning the live doc anyway so the checklist can save`);
        } else {
          console.log(`[DB] pushSubmission: archived ${removed.length} submissions`);
        }
      }

      let jsonSize = JSON.stringify(toSave).length;
      console.log(`[DB] pushSubmission: Document size after retention: ${Math.round(jsonSize / 1024)}KB (${toSave.length} submissions)`);

      // Safety valve: if still over limit after preserving current, strip current too
      if (jsonSize > 900000) {
        console.warn(`[DB] pushSubmission: Document still ${Math.round(jsonSize / 1024)}KB — stripping base64 from current submission too`);
        toSave = toSave.map(s => this.stripBase64Photos(s, false));
        jsonSize = JSON.stringify(toSave).length;
      }

      console.log(`[DB] pushSubmission: Saving ${toSave.length} total submissions`);
      const committed = await this.commitSubmissionsIfUnchanged(all, toSave);
      if (committed === 'ok') {
        if (toSave.length > 0) {
          this.remoteSet('submissionsPopulated', { populated: true, at: new Date().toISOString() });
        }
        const saved = toSave.find(s => s.id === submission.id) || submission;
        await this.writeLogbookRecord(saved);
        console.log('[DB] pushSubmission END: success=true');
        return true;
      }
      if (committed === 'conflict' && attempt === 0) {
        console.warn('[DB] pushSubmission: submissions changed since the read; retrying once');
        continue;
      }
      console.error(`[DB] pushSubmission END: success=false (${committed})`);
      return false;
    }
    console.error('[DB] pushSubmission END: success=false (conflict)');
    return false;
  }

  /**
   * Per-submission copy. A failure here must not fail the live checklist save.
   * Drafts update. Submitted records stay put except for an https photo swap.
   */
  private async writeLogbookRecord(submission: ChecklistSubmission): Promise<void> {
    if (!firestore || !this.currentOrgId) return;
    const incoming = buildLogbookRecord(submission, {
      source: 'client',
      note: 'written with the checklist save',
    });
    if (!incoming) return;
    try {
      const ref = firestore.doc(`organizations/${this.currentOrgId}/logbookSubmissions/${incoming.id}`);
      const snap = await ref.get();
      const existing = snap.exists ? (snap.data() as LogbookRecord) : null;
      const next = applyRecordWrite(existing, incoming);
      if (!next) return;
      await ref.set(next);
    } catch (error) {
      console.warn('[DB] immutable logbook record was not written; the live save still stands', error);
    }
  }

  /**
   * One-time, marker-guarded restore of Oct 6–12 submissions. Guarded
   * re-read (refuses empty), add-by-id only, size check, marker only after
   * a successful save.
   */
  async restoreOct6to12Submissions(): Promise<void> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(SUBMISSIONS_RESTORE_KEY, { done: false });
      if (marker.done) return;
      const res = await fetch(SUBMISSIONS_RESTORE_URL, { cache: 'no-store' });
      if (!res.ok) return;
      const restored = (await res.json()) as ChecklistSubmission[];
      if (!Array.isArray(restored) || restored.length !== SUBMISSIONS_RESTORE_COUNT) {
        console.error('[Restore] snapshot file invalid; skipping');
        return;
      }
      const live = await this.fetchSubmissionsForWrite();
      if (live === null || live.length === 0) {
        console.warn('[Restore] REFUSED — empty submissions read');
        return;
      }
      const { next, added } = mergeRestoredSubmissions(live, restored);
      if (next.length !== live.length + added) return;
      if (JSON.stringify(next).length > SUBMISSIONS_MAX_BYTES) {
        console.error('[Restore] REFUSED — merged submissions over size limit');
        return;
      }
      if (added > 0) {
        const committed = await this.commitSubmissionsIfUnchanged(live, next);
        const ok = committed === 'ok';
        if (!ok) return;
      }
      await this.remoteSet(SUBMISSIONS_RESTORE_KEY, {
        done: true, at: new Date().toISOString(), added, liveBefore: live.length, after: next.length,
      });
      console.log(`[Restore] Added ${added} Oct 6–12 submissions (${live.length} → ${next.length})`);
    } catch (e) {
      console.warn('[Restore] Oct 6–12 submissions restore failed:', e);
    }
  }

  /**
   * One-time, marker-guarded offboard through syncUser (the same guarded
   * read-modify-write Manager Hub uses). Each target has its own marker,
   * written only after that user's save sticks. Heath's and Gabriela's
   * marker keys are unchanged. Rafael's email-only v1 key is not runnable,
   * so that marker is never read or written. An empty users read does not
   * set markers. Submissions, reviews, and progress are not read or written.
   */
  async ensureOffboardedUsers(): Promise<void> {
    try {
      const arrayUsers = await this.remoteGet(DOC_KEYS.USERS, [] as User[]);
      const users = mergeUserRecords(arrayUsers, this.currentUserDocs());
      if (users.length === 0) return; // transient empty read — try next load
      for (const target of OFFBOARD_TARGETS) {
        try {
          if (!isRunnableOffboardTarget(target)) continue;
          const marker = await this.remoteGet<{ done: boolean }>(target.key, { done: false });
          if (marker.done) continue;
          const person = findUserForOffboard(users, target);
          const at = new Date().toISOString();
          if (person && needsOffboard(person)) {
            await this.syncUser(offboardedUser(person, at));
            const afterList = mergeUserRecords(await this.remoteGet(DOC_KEYS.USERS, [] as User[]), this.currentUserDocs());
            const after = afterList.find(u => u.id === person.id);
            if (!after || after.active !== false || after.role === 'ADMIN' || !after.offboarded || !after.offboardedAt) continue;
          }
          await this.remoteSet(target.key, { done: true, at, found: !!person });
          console.log(`[Firestore] globalSync: ${target.label} offboard marker set (found=${!!person})`);
        } catch (e) {
          console.warn(`[Firestore] offboard failed for ${target.label}:`, e);
        }
      }
    } catch (e) {
      console.warn('[Firestore] user offboard failed:', e);
    }
  }

  async fetchAuditFeedback(): Promise<AuditFeedback[]> {
    return this.remoteGet(DOC_KEYS.AI_AUDIT_FEEDBACK, []);
  }

  async pushAuditFeedback(entry: AuditFeedback): Promise<void> {
    const existing = await this.fetchAuditFeedback();
    // Keep last 50 entries to avoid bloating the AI prompt
    const updated = [entry, ...existing].slice(0, 50);
    await this.remoteSet(DOC_KEYS.AI_AUDIT_FEEDBACK, updated);
  }

  // ── Monthly performance reviews (not practice managerFeedback / aiAuditFeedback) ──

  async fetchPerformanceReviews(): Promise<PerformanceReview[]> {
    const rows = await this.remoteGet<PerformanceReview[]>(DOC_KEYS.PERFORMANCE_REVIEWS, []);
    return Array.isArray(rows) ? rows : [];
  }

  private async fetchPerformanceReviewsForWrite(): Promise<PerformanceReview[] | null> {
    const POPULATED_KEY = 'performanceReviewsPopulated';
    let existing = await this.fetchPerformanceReviews();
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchPerformanceReviews();
      if (existing.length === 0) {
        console.error('[Firestore] pushPerformanceReview REFUSED: reviews read empty but marker set');
        return null;
      }
    }
    return existing;
  }

  async pushPerformanceReview(review: PerformanceReview): Promise<PerformanceReview[] | null> {
    console.log(`[DB] pushPerformanceReview START: id=${review.id}, status=${review.status}, ${review.direction} ${review.period}`);

    const existing = await this.fetchPerformanceReviewsForWrite();
    if (existing === null) {
      return null;
    }

    const merged = upsertPerformanceReview(existing, review);
    if (!merged) {
      console.error('[Firestore] pushPerformanceReview REFUSED: invalid or locked submitted review');
      return null;
    }

    const pruned = prunePerformanceReviews(merged, currentReviewPeriod());
    const ok = await this.remoteSet(DOC_KEYS.PERFORMANCE_REVIEWS, pruned);
    if (!ok) return null;

    if (pruned.length > 0) {
      this.remoteSet('performanceReviewsPopulated', { populated: true, at: new Date().toISOString() });
    }

    console.log(`[DB] pushPerformanceReview END: ${pruned.length} reviews`);
    return pruned;
  }

  // ── SOP team performance reviews (People tab). Not performanceReviews. ──

  async fetchTeamPerformanceReviews(): Promise<TeamPerformanceReview[]> {
    const rows = await this.remoteGet<TeamPerformanceReview[]>(DOC_KEYS.TEAM_PERFORMANCE_REVIEWS, []);
    return Array.isArray(rows) ? rows : [];
  }

  private async fetchTeamPerformanceReviewsForWrite(): Promise<TeamPerformanceReview[] | null> {
    const POPULATED_KEY = 'teamPerformanceReviewsPopulated';
    let existing = await this.fetchTeamPerformanceReviews();
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchTeamPerformanceReviews();
      if (existing.length === 0) {
        console.error('[Firestore] pushTeamPerformanceReview REFUSED: reviews read empty but marker set');
        return null;
      }
    }
    return existing;
  }

  async pushTeamPerformanceReview(review: TeamPerformanceReview, actor: User): Promise<TeamPerformanceReview[] | null> {
    console.log(`[DB] pushTeamPerformanceReview START: id=${review.id}, status=${review.status}, ${review.reviewType} ${review.period}`);

    const existing = await this.fetchTeamPerformanceReviewsForWrite();
    if (existing === null) {
      return null;
    }

    const merged = upsertTeamPerformanceReview(existing, review, actor);
    if (!merged) {
      console.error('[Firestore] pushTeamPerformanceReview REFUSED: invalid, locked, or unauthorized');
      return null;
    }

    const pruned = pruneTeamPerformanceReviews(merged);
    const ok = await this.remoteSet(DOC_KEYS.TEAM_PERFORMANCE_REVIEWS, pruned);
    if (!ok) return null;

    if (pruned.length > 0) {
      this.remoteSet('teamPerformanceReviewsPopulated', { populated: true, at: new Date().toISOString() });
    }

    console.log(`[DB] pushTeamPerformanceReview END: ${pruned.length} reviews`);
    return pruned;
  }

  async fetchProgress(): Promise<UserProgress[]> {
    return this.remoteGet(DOC_KEYS.PROGRESS, []);
  }

  // DATA LOSS PREVENTION: pushProgress/deleteProgress are read-modify-write.
  // A transient empty read would make the merged result contain only the
  // incoming entries, wiping everyone else's training progress. Once progress
  // has been seen non-empty (marker), an empty read refuses to write.
  private async fetchProgressForWrite(): Promise<UserProgress[]> {
    const PROGRESS_POPULATED_KEY = 'progressPopulated';
    let existing = await this.fetchProgress();
    const marker = await this.remoteGet<{ populated: boolean }>(PROGRESS_POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      // Retry once, then refuse rather than wipe.
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchProgress();
      if (existing.length === 0) {
        console.error('[Firestore] pushProgress REFUSED: progress read empty but marker set');
        throw new Error('Training progress temporarily unavailable. Please try again in a moment.');
      }
    }
    if (existing.length > 0 && !marker.populated) {
      this.remoteSet(PROGRESS_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return existing;
  }

  /** Upload any file/blob (certificates, PDFs) to Storage; returns download URL. */
  async uploadFile(file: Blob, storagePath: string): Promise<string> {
    if (!storage) throw new Error('Firebase Storage not initialized');
    const snapshot = await storage.ref(storagePath).put(file);
    return snapshot.ref.getDownloadURL();
  }

  /**
   * Store a data URL in its own Firestore doc (same remoteSet path as all app
   * data). Used when Storage rejects the upload. Returns 'fsdoc:{docId}'.
   */
  async storeInlineFile(dataUrl: string, docId: string): Promise<string> {
    if (!isDataUrl(dataUrl)) throw new Error('Not a data URL');
    if (dataUrl.length > FSDOC_MAX_CHARS) throw new Error('File is too large (max ~650 KB). Please upload a smaller photo or PDF.');
    const ok = await this.remoteSet(docId, { dataUrl });
    if (!ok) throw new Error('Could not save file');
    return `${FSDOC_PREFIX}${docId}`;
  }

  /** Resolve 'fsdoc:' refs to a data URL; other URLs pass through. */
  async resolveFileUrl(url: string | undefined): Promise<string | undefined> {
    if (!url || !isFsDocRef(url)) return url;
    const doc = await this.remoteGet<{ dataUrl?: string }>(fsDocIdFromRef(url), {});
    return doc.dataUrl;
  }

  /** Storage first; on any Storage error fall back to a Firestore file doc. */
  async saveTrainingFile(dataUrl: string, storagePath: string, docId: string): Promise<string> {
    try {
      return await this.uploadPhoto(dataUrl, storagePath);
    } catch (e) {
      console.warn('[Storage] upload rejected, falling back to Firestore file doc:', e);
      return this.storeInlineFile(dataUrl, docId);
    }
  }

  async pushProgress(progress: UserProgress[]): Promise<void> {
    // Never put inline base64 in the shared progress doc — it hit the 1 MB cap.
    if (progress.some(entryHasInlineData)) {
      throw new Error('Upload did not finish — file must be uploaded to storage before saving.');
    }
    const existing = await this.fetchProgressForWrite();
    const merged = [...existing];
    progress.forEach(p => {
      const idx = merged.findIndex(m => m.userId === p.userId && m.lessonId === p.lessonId);
      if (idx > -1) merged[idx] = p;
      else merged.push(p);
    });
    const ok = await this.remoteSet(DOC_KEYS.PROGRESS, merged);
    if (!ok) {
      // remoteSet returns false (no throw) on the 1 MB guard or a failed write.
      throw new Error('Training progress could not be saved (storage limit or connection).');
    }
  }

  /**
   * One-time, marker-guarded: move inline base64 certificates/photos out of
   * the progress doc into Storage and keep only URLs. Uses the guarded
   * fetchProgressForWrite (refuses empty reads), re-reads before saving and
   * only swaps values that are still the same data URL. Nothing is removed
   * unless its upload succeeded.
   */
  async migrateInlineProgressFiles(): Promise<void> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(PROGRESS_INLINE_MIGRATION_KEY, { done: false });
      if (marker.done) return;
      const snapshot = await this.fetchProgressForWrite();
      const replacements = new Map<string, string>();
      let failed = 0;
      for (const p of snapshot) {
        const values: string[] = [];
        if (isDataUrl(p.fileUrl)) values.push(p.fileUrl);
        Object.values(p.checklistPhotos || {}).forEach(v => { if (isDataUrl(v)) values.push(v); });
        for (const [i, v] of values.entries()) {
          if (replacements.has(v)) continue;
          const path = `training/migrated/${safeSegment(p.userId)}/${safeSegment(p.lessonId)}-${i}.${extFromDataUrl(v)}`;
          try {
            replacements.set(v, await this.saveTrainingFile(v, path, progressFileDocId(p.userId, p.lessonId, 0, i)));
          } catch (e) {
            failed++;
            console.warn('[Firestore] progress migration upload failed:', path, e);
          }
        }
      }
      if (replacements.size > 0) {
        const latest = await this.fetchProgressForWrite();
        if (latest.length === 0) return;
        const { next, replaced } = applyMigratedUrls(latest, replacements);
        if (replaced > 0 && !(await this.remoteSet(DOC_KEYS.PROGRESS, next))) return;
        console.log(`[Firestore] Moved ${replaced} inline training file(s) to Storage`);
      }
      if (failed === 0) {
        await this.remoteSet(PROGRESS_INLINE_MIGRATION_KEY, { done: true, at: new Date().toISOString(), moved: replacements.size });
      }
    } catch (e) {
      console.warn('[Firestore] progress inline-file migration failed:', e);
    }
  }

  async deleteProgress(userId: string, lessonId: string): Promise<void> {
    const existing = await this.fetchProgressForWrite();
    const filtered = existing.filter(p => !(p.userId === userId && p.lessonId === lessonId));
    await this.remoteSet(DOC_KEYS.PROGRESS, filtered);
  }

  // ── Templates (with fetch-merge-save to prevent overwrites) ──

  async fetchTemplates(): Promise<ChecklistTemplate[]> {
    return this.remoteGet(DOC_KEYS.TEMPLATES, []);
  }

  async pushTemplates(templates: ChecklistTemplate[]): Promise<void> {
    await this.remoteSet(DOC_KEYS.TEMPLATES, templates);
  }

  /**
   * Update a single template using fetch-merge-save pattern.
   * This prevents overwriting other users' changes.
   */
  async updateTemplate(template: ChecklistTemplate): Promise<boolean> {
    console.log(`[DB] updateTemplate: Fetching latest templates before merge...`);
    const current = await this.fetchTemplates();

    const existingIdx = current.findIndex(t => t.id === template.id);
    let next;
    if (existingIdx > -1) {
      next = current.map((t, i) => i === existingIdx ? template : t);
      console.log(`[DB] updateTemplate: Merged update for ${template.id} at index ${existingIdx}`);
    } else {
      next = [...current, template];
      console.log(`[DB] updateTemplate: Added new template ${template.id}`);
    }

    return this.remoteSet(DOC_KEYS.TEMPLATES, next);
  }

  /**
   * Delete a template using fetch-merge-save pattern.
   */
  async deleteTemplate(templateId: string): Promise<boolean> {
    console.log(`[DB] deleteTemplate: Fetching latest templates before delete...`);
    const current = await this.fetchTemplates();
    const next = current.filter(t => t.id !== templateId);
    console.log(`[DB] deleteTemplate: Removing ${templateId}, ${current.length} → ${next.length} templates`);
    return this.remoteSet(DOC_KEYS.TEMPLATES, next);
  }

  /**
   * One-time: if Prosper has no SHIFT_CHANGE, clone Little Elm's live
   * Mid-Shift template (same name, hours, tasks). Marker-guarded.
   * Does not invent tasks when Little Elm has no SHIFT_CHANGE.
   */
  private async ensureProsperMidshiftFromElm(
    templates: ChecklistTemplate[],
  ): Promise<ChecklistTemplate[]> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(
        PROSPER_MIDSHIFT_REMATCH_KEY,
        { done: false },
      );
      if (marker.done) return templates;

      const decision = decideProsperMidshiftRematch(templates);
      if (decision.kind === 'skip-empty' || decision.kind === 'no-source') {
        return templates;
      }
      if (decision.kind === 'already-has') {
        await this.remoteSet(PROSPER_MIDSHIFT_REMATCH_KEY, {
          done: true,
          at: new Date().toISOString(),
          reason: 'already-has',
        });
        return templates;
      }

      // Fetch-merge-save (same path as updateTemplate). Refuse an empty
      // re-read — that is almost always transient and would wipe live lists.
      const current = await this.fetchTemplates();
      if (current.length === 0) {
        console.warn('[Firestore] globalSync: Prosper midshift rematch REFUSED — empty template re-read');
        return templates;
      }
      const latest = decideProsperMidshiftRematch(current);
      if (latest.kind === 'already-has') {
        await this.remoteSet(PROSPER_MIDSHIFT_REMATCH_KEY, {
          done: true,
          at: new Date().toISOString(),
          reason: 'already-has',
        });
        return current;
      }
      if (latest.kind !== 'clone') {
        return current;
      }

      const next = [...current, latest.template];
      const saved = await this.remoteSet(DOC_KEYS.TEMPLATES, next);
      if (!saved) {
        console.warn('[Firestore] globalSync: Prosper midshift clone write failed — will retry on next full sync');
        return templates;
      }
      await this.remoteSet(PROSPER_MIDSHIFT_REMATCH_KEY, {
        done: true,
        at: new Date().toISOString(),
        reason: 'cloned',
        sourceId: current.find(t => t.storeId === STORE_ELM && t.type === 'SHIFT_CHANGE')?.id,
        cloneId: latest.template.id,
      });
      console.log(`[Firestore] globalSync: Cloned Little Elm SHIFT_CHANGE → Prosper (${latest.template.id})`);
      return next;
    } catch (e) {
      console.warn('[Firestore] globalSync: Prosper midshift rematch failed:', e);
      return templates;
    }
  }

  /**
   * One-time: restore photo requirements on mapped Prosper tasks that
   * currently require none. Never lowers an existing count or adds tasks.
   * Marker-guarded. Refuses to write when a re-read comes back empty.
   */
  private async ensureProsperPhotosRestored(
    templates: ChecklistTemplate[],
  ): Promise<ChecklistTemplate[]> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(
        PROSPER_PHOTO_RESTORE_KEY,
        { done: false },
      );
      if (marker.done) return templates;

      const preview = applyProsperPhotoRestore(templates);
      if (preview.changed.length === 0) {
        await this.remoteSet(PROSPER_PHOTO_RESTORE_KEY, {
          done: true,
          at: new Date().toISOString(),
          changed: [],
        });
        return templates;
      }

      // Fetch-merge-save. Refuse an empty re-read — that is almost always
      // transient and would wipe live lists.
      const current = await this.fetchTemplates();
      if (!Array.isArray(current) || current.length === 0) {
        console.warn('[Firestore] globalSync: Prosper photo restore REFUSED — empty template re-read');
        return templates;
      }

      const { next, changed } = applyProsperPhotoRestore(current);
      const saved = await this.remoteSet(DOC_KEYS.TEMPLATES, next);
      if (!saved) {
        console.warn('[Firestore] globalSync: Prosper photo restore write failed — will retry on next full sync');
        return templates;
      }
      await this.remoteSet(PROSPER_PHOTO_RESTORE_KEY, {
        done: true,
        at: new Date().toISOString(),
        changed,
      });
      console.log(`[Firestore] globalSync: Restored Prosper photo requirements (${changed.join(', ')})`);
      return next;
    } catch (e) {
      console.warn('[Firestore] globalSync: Prosper photo restore failed:', e);
      return templates;
    }
  }

  // ── Curriculum (with fetch-merge-save) ──

  async fetchCurriculum(): Promise<TrainingModule[]> {
    return this.remoteGet(DOC_KEYS.CURRICULUM, []);
  }

  async pushCurriculum(curriculum: TrainingModule[]): Promise<void> {
    await this.remoteSet(DOC_KEYS.CURRICULUM, curriculum);
  }

  async updateModule(module: TrainingModule): Promise<boolean> {
    console.log(`[DB] updateModule: Fetching latest curriculum before merge...`);
    const current = await this.fetchCurriculum();

    const existingIdx = current.findIndex(m => m.id === module.id);
    let next;
    if (existingIdx > -1) {
      next = current.map((m, i) => i === existingIdx ? module : m);
    } else {
      next = [...current, module];
    }

    return this.remoteSet(DOC_KEYS.CURRICULUM, next);
  }

  // ── Manual (with fetch-merge-save) ──

  async fetchManual(): Promise<ManualSection[]> {
    return this.remoteGet(DOC_KEYS.MANUAL, []);
  }

  async pushManual(manual: ManualSection[]): Promise<void> {
    await this.remoteSet(DOC_KEYS.MANUAL, manual);
  }

  async updateManualSection(section: ManualSection): Promise<boolean> {
    console.log(`[DB] updateManualSection: Fetching latest manual before merge...`);
    const current = await this.fetchManual();

    const existingIdx = current.findIndex(s => s.id === section.id);
    let next;
    if (existingIdx > -1) {
      next = current.map((s, i) => i === existingIdx ? section : s);
    } else {
      next = [...current, section];
    }

    return this.remoteSet(DOC_KEYS.MANUAL, next);
  }

  // ── Recipes (with fetch-merge-save) ──

  async fetchRecipes(): Promise<Recipe[]> {
    return this.remoteGet(DOC_KEYS.RECIPES, []);
  }

  async pushRecipes(recipes: Recipe[]): Promise<void> {
    await this.remoteSet(DOC_KEYS.RECIPES, recipes);
  }

  async updateRecipe(recipe: Recipe): Promise<boolean> {
    console.log(`[DB] updateRecipe: Fetching latest recipes before merge...`);
    const current = await this.fetchRecipes();

    const existingIdx = current.findIndex(r => r.id === recipe.id);
    let next;
    if (existingIdx > -1) {
      next = current.map((r, i) => i === existingIdx ? recipe : r);
    } else {
      next = [...current, recipe];
    }

    return this.remoteSet(DOC_KEYS.RECIPES, next);
  }

  async deleteRecipe(recipeId: string): Promise<boolean> {
    const current = await this.fetchRecipes();
    const next = current.filter(r => r.id !== recipeId);
    return this.remoteSet(DOC_KEYS.RECIPES, next);
  }

  async fetchDeposits(): Promise<CashDeposit[]> {
    return this.remoteGet(DOC_KEYS.DEPOSITS, []);
  }

  async pushDeposit(deposit: CashDeposit): Promise<boolean> {
    console.log(`[DB] pushDeposit START: id=${deposit.id}, storeId=${deposit.storeId}`);

    const all = await this.fetchDeposits();
    console.log(`[DB] pushDeposit: Fetched ${all.length} existing deposits`);

    const existingIdx = all.findIndex(d => d.id === deposit.id);
    let next;
    if (existingIdx > -1) {
      console.log(`[DB] pushDeposit: Updating existing deposit at index ${existingIdx}`);
      next = all.map((d, i) => i === existingIdx ? deposit : d);
    } else {
      console.log(`[DB] pushDeposit: Adding new deposit`);
      next = [deposit, ...all];
    }

    console.log(`[DB] pushDeposit: Saving ${next.length} total deposits`);
    const success = await this.remoteSet(DOC_KEYS.DEPOSITS, next);
    console.log(`[DB] pushDeposit END: success=${success}`);
    return success;
  }

  async fetchGoogleReviews(): Promise<GoogleReviewsData> {
    return this.remoteGet(DOC_KEYS.GOOGLE_REVIEWS, { trackedReviews: [], lastPolled: {} });
  }

  async pushGoogleReviews(data: GoogleReviewsData): Promise<boolean> {
    // Deduplicate by review ID before saving
    const uniqueMap = new Map(data.trackedReviews.map(r => [r.id, r]));
    data.trackedReviews = Array.from(uniqueMap.values());
    return this.remoteSet(DOC_KEYS.GOOGLE_REVIEWS, data);
  }

  // ── Order Attribution ──

  private async fetchAttributedOrderDocs(): Promise<AttributedOrder[]> {
    if (!firestore || !this.currentOrgId) return [];
    try {
      const snap = await firestore.collection(`organizations/${this.currentOrgId}/attributedOrders`).get();
      const orders: AttributedOrder[] = [];
      snap.forEach((docSnap: any) => {
        const raw = docSnap.data() || {};
        const order = raw.id ? raw : raw.data;
        if (order?.id) orders.push(order as AttributedOrder);
      });
      return orders;
    } catch (error) {
      console.warn('[Firestore] attributed order docs unreadable; array remains the fallback', error);
      return [];
    }
  }

  private async writeAttributedOrderDocs(orders: AttributedOrder[]): Promise<number> {
    if (!firestore || !this.currentOrgId) return 0;
    let written = 0;
    for (const order of orders) {
      const id = orderDocId(order);
      if (!id) continue;
      try {
        await firestore.doc(`organizations/${this.currentOrgId}/attributedOrders/${id}`).set(removeUndefined({
          ...order,
          updatedAt: new Date().toISOString(),
        }));
        written++;
      } catch (error) {
        console.warn(`[Firestore] attributed order doc ${id} was not written`, error);
      }
    }
    return written;
  }

  private async loadAttributedOrders(): Promise<{ orders: AttributedOrder[]; arrayOk: boolean }> {
    const strict = await this.remoteGetStrict<AttributedOrder[]>(DOC_KEYS.ATTRIBUTED_ORDERS);
    const docs = await this.fetchAttributedOrderDocs();
    if (!strict.ok) return { orders: docs, arrayOk: false };
    const arrayOrders = strict.missing || !Array.isArray(strict.data) ? [] : strict.data;
    return { orders: mergeAttributedOrders(arrayOrders, docs), arrayOk: true };
  }

  async fetchAttributedOrders(storeId?: string, startDate?: string, endDate?: string): Promise<AttributedOrder[]> {
    const { orders: allOrders } = await this.loadAttributedOrders();

    // Filter by store and date range if provided
    let filtered = allOrders;

    if (storeId) {
      filtered = filtered.filter(o => o.storeId === storeId);
    }

    if (startDate) {
      const start = new Date(startDate);
      filtered = filtered.filter(o => new Date(o.openedAt) >= start);
    }

    if (endDate) {
      const end = new Date(endDate);
      end.setHours(23, 59, 59, 999);
      filtered = filtered.filter(o => new Date(o.openedAt) <= end);
    }

    return filtered;
  }

  /**
   * Clear all attributed orders for a store (forces fresh re-attribution on next sync)
   */
  async clearAttributedOrders(storeId?: string): Promise<boolean> {
    // Per-order docs are kept. Clearing them would drop history the oversized
    // array can no longer be trusted to hold. Re-attribution overwrites a doc
    // by id. The legacy array is filtered only when the write still fits.
    const loaded = await this.loadAttributedOrders();
    if (!loaded.arrayOk) {
      console.warn('[DB] clearAttributedOrders: array unreadable; order docs were left in place');
      return false;
    }
    const filtered = storeId ? loaded.orders.filter(o => o.storeId !== storeId) : [];
    console.log(`[DB] clearAttributedOrders: array would drop ${loaded.orders.length - filtered.length}; order docs kept`);
    if (!arrayWriteFits(filtered)) {
      console.warn('[DB] clearAttributedOrders: array still over the size guard; not written');
      return false;
    }
    return this.remoteSet(DOC_KEYS.ATTRIBUTED_ORDERS, filtered);
  }

  async pushAttributedOrders(orders: AttributedOrder[]): Promise<boolean> {
    console.log(`[DB] pushAttributedOrders START: ${orders.length} new orders`);
    const written = await this.writeAttributedOrderDocs(orders);
    const loaded = await this.loadAttributedOrders();
    if (!loaded.arrayOk) {
      console.warn(`[DB] pushAttributedOrders: array unreadable (${written} order docs written). Array was not replaced.`);
      return written > 0 || orders.length === 0;
    }

    const orderMap = new Map<string, AttributedOrder>();
    loaded.orders.forEach(o => orderMap.set(`${o.id}-${o.checkGuid}`, o));
    let newCount = 0;
    orders.forEach(o => {
      const key = `${o.id}-${o.checkGuid}`;
      if (!orderMap.has(key)) newCount++;
      orderMap.set(key, o);
    });
    const merged = Array.from(orderMap.values());
    merged.sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());

    // The legacy array used to drop anything older than 90 days. Those rows
    // now live in their own docs, so the array only keeps a fitting window.
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);
    let pruned = merged.filter(o => new Date(o.openedAt) >= cutoff);
    if (!arrayWriteFits(pruned)) {
      console.warn(`[DB] pushAttributedOrders: array is over the size guard (${pruned.length} rows). Order docs were written (${written}); array was not replaced.`);
      return written > 0 || orders.length === 0;
    }
    console.log(`[DB] pushAttributedOrders: Saving ${pruned.length} array rows (${newCount} new, ${written} docs)`);
    const success = await this.remoteSet(DOC_KEYS.ATTRIBUTED_ORDERS, pruned);
    console.log(`[DB] pushAttributedOrders END: success=${success}`);
    return success || written > 0;
  }

  // ── FCM Token Management ──

  async saveFCMToken(token: {
    userId: string;
    userEmail: string;
    storeId: string;
    token: string;
    createdAt: string;
    userAgent: string;
  }): Promise<boolean> {
    console.log(`[DB] saveFCMToken: Saving token for ${token.userEmail}`);
    const existing = await this.remoteGet<any[]>(DOC_KEYS.FCM_TOKENS, []);

    // Remove any existing token for this user on this device
    const filtered = existing.filter(t =>
      !(t.userId === token.userId && t.userAgent === token.userAgent)
    );

    // Add new token
    filtered.push(token);

    return this.remoteSet(DOC_KEYS.FCM_TOKENS, filtered);
  }

  async removeFCMToken(userId: string, token: string): Promise<boolean> {
    console.log(`[DB] removeFCMToken: Removing token for user ${userId}`);
    const existing = await this.remoteGet<any[]>(DOC_KEYS.FCM_TOKENS, []);
    const filtered = existing.filter(t => !(t.userId === userId && t.token === token));
    return this.remoteSet(DOC_KEYS.FCM_TOKENS, filtered);
  }

  async getManagerTokensForStore(storeId: string): Promise<any[]> {
    const allTokens = await this.remoteGet<any[]>(DOC_KEYS.FCM_TOKENS, []);
    return allTokens.filter(t => t.storeId === storeId);
  }

  async getAllFCMTokens(): Promise<any[]> {
    return this.remoteGet<any[]>(DOC_KEYS.FCM_TOKENS, []);
  }

  async getGoogleReviewsData(): Promise<{ trackedReviews: any[]; lastPolled: Record<string, string> }> {
    return this.remoteGet(DOC_KEYS.GOOGLE_REVIEWS, { trackedReviews: [], lastPolled: {} });
  }

  async getAttributedOrders(): Promise<any[]> {
    const { orders } = await this.loadAttributedOrders();
    return orders;
  }

  // ── Archived Leaderboards ──

  async getArchivedLeaderboards(): Promise<ArchivedLeaderboard[]> {
    return this.remoteGet<ArchivedLeaderboard[]>(DOC_KEYS.ARCHIVED_LEADERBOARDS, []);
  }

  async getArchivedLeaderboard(monthKey: string, storeId: string): Promise<ArchivedLeaderboard | null> {
    const all = await this.getArchivedLeaderboards();
    return all.find(a => a.id === monthKey && a.storeId === storeId) || null;
  }

  async getPreviousMonthLeaderboard(storeId: string): Promise<ArchivedLeaderboard | null> {
    const now = new Date();
    const prevMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const monthKey = `${prevMonth.getFullYear()}-${String(prevMonth.getMonth() + 1).padStart(2, '0')}`;
    return this.getArchivedLeaderboard(monthKey, storeId);
  }

  async saveArchivedLeaderboard(archive: ArchivedLeaderboard): Promise<boolean> {
    console.log(`[DB] saveArchivedLeaderboard: Saving ${archive.id} for store ${archive.storeId}`);
    const existing = await this.getArchivedLeaderboards();

    // Check if this month was already archived for this store
    const existingIdx = existing.findIndex(a => a.id === archive.id && a.storeId === archive.storeId);

    let next: ArchivedLeaderboard[];
    if (existingIdx > -1) {
      console.log(`[DB] saveArchivedLeaderboard: Updating existing archive`);
      next = existing.map((a, i) => i === existingIdx ? archive : a);
    } else {
      console.log(`[DB] saveArchivedLeaderboard: Adding new archive`);
      next = [archive, ...existing];
    }

    // Keep only last 12 months of archives per store to prevent bloat
    const cutoffDate = new Date();
    cutoffDate.setMonth(cutoffDate.getMonth() - 12);
    const cutoffKey = `${cutoffDate.getFullYear()}-${String(cutoffDate.getMonth() + 1).padStart(2, '0')}`;
    next = next.filter(a => a.id >= cutoffKey);

    return this.remoteSet(DOC_KEYS.ARCHIVED_LEADERBOARDS, next);
  }

  // ── Inventory (per-store documents) ──

  private inventoryItemsKey(storeId: string): string {
    return `${DOC_KEYS.INVENTORY_ITEMS}-${storeId}`;
  }

  private inventoryCountsKey(storeId: string): string {
    return `${DOC_KEYS.INVENTORY_COUNTS}-${storeId}`;
  }

  async fetchInventoryItems(storeId: string): Promise<InventoryItem[]> {
    const key = this.inventoryItemsKey(storeId);
    const items = await this.remoteGet<InventoryItem[]>(key, []);
    if (items.length === 0) {
      console.log(`[DB] fetchInventoryItems(${storeId}): Got empty array, retrying once...`);
      return this.remoteGet<InventoryItem[]>(key, []);
    }
    return items;
  }

  async pushInventoryItems(storeId: string, items: InventoryItem[]): Promise<boolean> {
    console.log(`[DB] pushInventoryItems(${storeId}): Saving ${items.length} items`);
    return this.remoteSet(this.inventoryItemsKey(storeId), items);
  }

  async fetchInventoryCounts(storeId: string): Promise<InventoryCount[]> {
    const counts = await this.remoteGet<InventoryCount[]>(this.inventoryCountsKey(storeId), []);

    // One-time migration: check the legacy non-suffixed key for counts
    // that were saved before per-store documents were introduced
    try {
      const legacy = await this.remoteGet<InventoryCount[]>(DOC_KEYS.INVENTORY_COUNTS, []);
      if (legacy.length > 0) {
        const forThisStore = legacy.filter(c => c.storeId === storeId);
        if (forThisStore.length > 0) {
          const existingIds = new Set(counts.map(c => c.id));
          const newFromLegacy = forThisStore.filter(c => !existingIds.has(c.id));
          if (newFromLegacy.length > 0) {
            console.log(`[DB] fetchInventoryCounts: Migrating ${newFromLegacy.length} legacy count(s) for ${storeId}`);
            const merged = [...counts, ...newFromLegacy];
            await this.remoteSet(this.inventoryCountsKey(storeId), merged);
            // Remove migrated counts from legacy doc
            const remaining = legacy.filter(c => c.storeId !== storeId);
            await this.remoteSet(DOC_KEYS.INVENTORY_COUNTS, remaining.length > 0 ? remaining : []);
            return merged;
          }
        }
      }
    } catch (e) {
      console.warn('[DB] fetchInventoryCounts: Legacy migration check failed:', e);
    }

    return counts;
  }

  // ── Warehouse Inventory (admin) ──

  async fetchWarehouseItems(): Promise<WarehouseItem[]> {
    return this.remoteGet<WarehouseItem[]>(DOC_KEYS.WAREHOUSE_ITEMS, []);
  }

  async pushWarehouseItems(items: WarehouseItem[]): Promise<boolean> {
    // DATA LOSS PREVENTION: refuse to overwrite a previously-populated doc
    // with an empty list caused by a transient read upstream.
    const WAREHOUSE_POPULATED_KEY = 'warehousePopulated';
    const marker = await this.remoteGet<{ populated: boolean }>(WAREHOUSE_POPULATED_KEY, { populated: false });
    if (items.length === 0 && marker.populated) {
      console.error('[Firestore] pushWarehouseItems REFUSED: empty write over populated doc');
      return false;
    }
    const ok = await this.remoteSet(DOC_KEYS.WAREHOUSE_ITEMS, items);
    if (ok && items.length > 0 && !marker.populated) {
      this.remoteSet(WAREHOUSE_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return ok;
  }

  async fetchWarehouseTransactions(): Promise<WarehouseTransaction[]> {
    return this.remoteGet<WarehouseTransaction[]>(DOC_KEYS.WAREHOUSE_TRANSACTIONS, []);
  }

  /** Append-only transaction log — read-modify-write with empty-read guard. */
  async appendWarehouseTransaction(tx: WarehouseTransaction): Promise<WarehouseTransaction[] | null> {
    const TX_POPULATED_KEY = 'warehouseTxPopulated';
    let existing = await this.fetchWarehouseTransactions();
    const marker = await this.remoteGet<{ populated: boolean }>(TX_POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      // Retry once, then refuse rather than wipe the ledger.
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchWarehouseTransactions();
      if (existing.length === 0) {
        console.error('[Firestore] appendWarehouseTransaction REFUSED: ledger read empty but marker set');
        return null;
      }
    }
    const next = [tx, ...existing];
    const ok = await this.remoteSet(DOC_KEYS.WAREHOUSE_TRANSACTIONS, next);
    if (!ok) return null;
    if (!marker.populated) {
      this.remoteSet(TX_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return next;
  }

  async pushInventoryCount(count: InventoryCount): Promise<boolean> {
    const storeId = count.storeId;
    console.log(`[DB] pushInventoryCount: id=${count.id}, store=${storeId}, date=${count.date}`);

    const all = await this.fetchInventoryCounts(storeId);
    const existingIdx = all.findIndex(c => c.id === count.id);
    let next: InventoryCount[];

    if (existingIdx > -1) {
      next = all.map((c, i) => i === existingIdx ? count : c);
    } else {
      next = [count, ...all];
    }

    // Prune counts older than 90 days
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 90);
    const cutoffStr = cutoff.toISOString().split('T')[0];
    const beforePrune = next.length;
    next = next.filter(c => c.date >= cutoffStr);
    if (next.length < beforePrune) {
      console.log(`[DB] pushInventoryCount: Pruned ${beforePrune - next.length} counts older than 90 days`);
    }

    return this.remoteSet(this.inventoryCountsKey(storeId), next);
  }

  // ── Food 86 events + closing leftover/waste (per-store docs) ──

  private food86EventsKey(storeId: string): string {
    return `${DOC_KEYS.FOOD_86_EVENTS}-${storeId}`;
  }

  private foodClosingWasteKey(storeId: string): string {
    return `${DOC_KEYS.FOOD_CLOSING_WASTE}-${storeId}`;
  }

  private pruneByBusinessDate<T extends { businessDate: string }>(rows: T[], days = 90): T[] {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffStr = cutoff.toISOString().split('T')[0];
    return rows.filter(r => r.businessDate >= cutoffStr);
  }

  async fetchFood86Events(storeId: string): Promise<Food86Event[]> {
    const key = this.food86EventsKey(storeId);
    let events = await this.remoteGet<Food86Event[]>(key, []);
    if (!Array.isArray(events) || events.length === 0) {
      console.log(`[DB] fetchFood86Events(${storeId}): empty, retrying once...`);
      events = await this.remoteGet<Food86Event[]>(key, []);
    }
    return Array.isArray(events) ? events : [];
  }

  async recordFood86Event(event: Food86Event): Promise<Food86Event[] | null> {
    return this.recordFood86Events([event]);
  }

  async recordFood86Events(incoming: Food86Event[]): Promise<Food86Event[] | null> {
    if (incoming.length === 0) return [];
    const storeId = incoming[0].storeId;
    const POPULATED_KEY = `food86Populated-${storeId}`;

    let existing = await this.fetchFood86Events(storeId);
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchFood86Events(storeId);
      if (existing.length === 0) {
        console.error('[Firestore] recordFood86Events REFUSED: empty read but marker set');
        return null;
      }
    }

    const map = new Map<string, Food86Event>();
    existing.forEach(e => map.set(`${e.businessDate}:${e.itemGuid}`, e));

    for (const event of incoming) {
      const key = `${event.businessDate}:${event.itemGuid}`;
      const prev = map.get(key);
      if (!prev || event.soldOutAt < prev.soldOutAt) {
        map.set(key, prev ? { ...prev, ...event, soldOutAt: event.soldOutAt } : event);
      }
    }

    const next = this.pruneByBusinessDate(Array.from(map.values()));
    const ok = await this.remoteSet(this.food86EventsKey(storeId), next);
    if (!ok) return null;
    if (next.length > 0 && !marker.populated) {
      this.remoteSet(POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return next;
  }

  async fetchFoodClosingWaste(storeId: string, businessDate?: string): Promise<FoodClosingWasteEntry[]> {
    const key = this.foodClosingWasteKey(storeId);
    let rows = await this.remoteGet<FoodClosingWasteEntry[]>(key, []);
    if (!Array.isArray(rows) || rows.length === 0) {
      console.log(`[DB] fetchFoodClosingWaste(${storeId}): empty, retrying once...`);
      rows = await this.remoteGet<FoodClosingWasteEntry[]>(key, []);
    }
    const list = Array.isArray(rows) ? rows : [];
    return businessDate ? list.filter(r => r.businessDate === businessDate) : list;
  }

  /** One leftover/waste row. Queued per store so overlapping blurs cannot drop rows. */
  async upsertFoodClosingWaste(entry: FoodClosingWasteEntry): Promise<FoodClosingWasteEntry[] | null> {
    return this.upsertFoodClosingWasteBatch([entry]);
  }

  /**
   * Save several leftover/waste rows in ONE read-modify-write, queued behind
   * any save already running for this store. Used by the close submit to
   * re-save every row so a dropped blur save cannot lose an entry.
   */
  async upsertFoodClosingWasteBatch(entries: FoodClosingWasteEntry[]): Promise<FoodClosingWasteEntry[] | null> {
    const list = (entries || []).filter(e => e && e.storeId && e.businessDate && e.itemGuid);
    if (list.length === 0) return null;
    const storeId = list[0].storeId;
    if (list.some(e => e.storeId !== storeId)) {
      console.error('[Firestore] upsertFoodClosingWasteBatch REFUSED: mixed stores');
      return null;
    }
    return this.enqueueWasteWrite(storeId, () => this.writeFoodClosingWasteRows(storeId, list));
  }

  private enqueueWasteWrite = createKeyedSerialQueue();

  private async writeFoodClosingWasteRows(storeId: string, entries: FoodClosingWasteEntry[]): Promise<FoodClosingWasteEntry[] | null> {
    const POPULATED_KEY = `foodWastePopulated-${storeId}`;

    let existing = await this.fetchFoodClosingWaste(storeId);
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchFoodClosingWaste(storeId);
      if (existing.length === 0) {
        console.error('[Firestore] upsertFoodClosingWaste REFUSED: empty read but marker set');
        return null;
      }
    }

    const next = this.pruneByBusinessDate(mergeWasteEntries(existing, entries));
    const ok = await this.remoteSet(this.foodClosingWasteKey(storeId), next);
    if (!ok) return null;
    if (next.length > 0 && !marker.populated) {
      this.remoteSet(POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return next;
  }

  // ── Nightly waste log (catalog + food). Does not touch foodClosingWaste. ──

  private wasteEntriesKey(storeId: string): string {
    return `${DOC_KEYS.WASTE_ENTRIES}-${storeId}`;
  }

  private enqueueWasteLogWrite = createKeyedSerialQueue();

  async fetchWasteLog(storeId: string): Promise<WasteLogDay[]> {
    const key = this.wasteEntriesKey(storeId);
    let rows = await this.remoteGet<WasteLogDay[]>(key, []);
    if (!Array.isArray(rows) || rows.length === 0) {
      rows = await this.remoteGet<WasteLogDay[]>(key, []);
    }
    return Array.isArray(rows) ? rows : [];
  }

  private async loadWasteLogForWrite(storeId: string): Promise<WasteLogDay[] | null> {
    const POPULATED_KEY = `wasteEntriesPopulated-${storeId}`;
    let existing = await this.fetchWasteLog(storeId);
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    if (existing.length === 0 && marker.populated) {
      await new Promise(r => setTimeout(r, 500));
      existing = await this.fetchWasteLog(storeId);
      if (existing.length === 0) {
        console.error('[Firestore] waste log REFUSED: empty read but marker set');
        return null;
      }
    }
    return existing;
  }

  private async commitWasteLog(storeId: string, days: WasteLogDay[]): Promise<WasteLogDay[] | null> {
    const POPULATED_KEY = `wasteEntriesPopulated-${storeId}`;
    const marker = await this.remoteGet<{ populated: boolean }>(POPULATED_KEY, { populated: false });
    const next = this.pruneByBusinessDate(days);
    const ok = await this.remoteSet(this.wasteEntriesKey(storeId), next);
    if (!ok) return null;
    if (next.length > 0 && !marker.populated) {
      this.remoteSet(POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    return next;
  }

  async upsertWasteLogEntry(entry: WasteLogEntry): Promise<WasteLogDay[] | null> {
    return this.enqueueWasteLogWrite(entry.storeId, async () => {
      const existing = await this.loadWasteLogForWrite(entry.storeId);
      if (!existing) return null;
      const merged = upsertWasteEntry(existing, entry);
      if (merged.error) {
        console.error('[Firestore] upsertWasteLogEntry refused:', merged.error);
        return null;
      }
      return this.commitWasteLog(entry.storeId, merged.days);
    });
  }

  async removeWasteLogEntry(storeId: string, businessDate: string, entryId: string): Promise<WasteLogDay[] | null> {
    return this.enqueueWasteLogWrite(storeId, async () => {
      const existing = await this.loadWasteLogForWrite(storeId);
      if (!existing) return null;
      return this.commitWasteLog(storeId, removeWasteEntry(existing, businessDate, entryId));
    });
  }

  async markNothingWasted(marker: { storeId: string; businessDate: string; by: string; byName?: string; at: string }): Promise<WasteLogDay[] | null> {
    return this.enqueueWasteLogWrite(marker.storeId, async () => {
      const existing = await this.loadWasteLogForWrite(marker.storeId);
      if (!existing) return null;
      const merged = applyNothingWasted(existing, marker);
      if (merged.error) {
        console.error('[Firestore] markNothingWasted refused:', merged.error);
        return null;
      }
      return this.commitWasteLog(marker.storeId, merged.days);
    });
  }

  /**
   * One-time Dec 2026 par sheet. Marker only after both stores write.
   * An empty read on a store that was already seeded does not set the marker
   * and does not replace the catalog.
   */
  async ensureParSheetDec2026(): Promise<void> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(PAR_SHEET_DEC_2026_KEY, { done: false });
      if (marker.done) return;
      const stores = ['store-prosper', 'store-elm'] as const;
      const pending: { storeId: string; items: InventoryItem[] }[] = [];
      for (const storeId of stores) {
        const seedMarker = await this.remoteGet<{ seeded: boolean }>(`inventorySeeded-${storeId}`, { seeded: false });
        const existing = await this.fetchInventoryItems(storeId);
        if (existing.length === 0) {
          if (seedMarker.seeded) {
            console.warn(`[Firestore] par sheet: ${storeId} read empty but inventory was seeded — refusing`);
          }
          return;
        }
        const applied = applyParSheet(existing, storeId);
        if (applied.changed) pending.push({ storeId, items: applied.items });
      }
      for (const row of pending) {
        const ok = await this.pushInventoryItems(row.storeId, row.items);
        if (!ok) return;
      }
      await this.remoteSet(PAR_SHEET_DEC_2026_KEY, { done: true, at: new Date().toISOString() });
      console.log('[Firestore] globalSync: December 2026 par sheet applied');
    } catch (e) {
      console.warn('[Firestore] December 2026 par sheet failed:', e);
    }
  }

  /**
   * One-time catalog revision. Marker only after both stores write.
   * Removes the rows Daniel dropped (kept inactive so old counts still name
   * them), moves Freezer to the fridge, and groups the count by product.
   * An empty read on a store that was already seeded does not set the marker.
   */
  async ensureInventoryCatalog(): Promise<void> {
    try {
      const marker = await this.remoteGet<{ done: boolean }>(INVENTORY_CATALOG_KEY, { done: false });
      if (marker.done) return;
      const stores = ['store-prosper', 'store-elm'] as const;
      const pending: { storeId: string; items: InventoryItem[] }[] = [];
      for (const storeId of stores) {
        const seedMarker = await this.remoteGet<{ seeded: boolean }>(`inventorySeeded-${storeId}`, { seeded: false });
        const existing = await this.fetchInventoryItems(storeId);
        if (existing.length === 0) {
          if (seedMarker.seeded) {
            console.warn(`[Firestore] inventory catalog: ${storeId} read empty but inventory was seeded — refusing`);
          }
          return;
        }
        const applied = applyInventoryCatalog(existing);
        if (applied.changed) pending.push({ storeId, items: applied.items });
      }
      for (const row of pending) {
        const ok = await this.pushInventoryItems(row.storeId, row.items);
        if (!ok) return;
      }
      await this.remoteSet(INVENTORY_CATALOG_KEY, { done: true, at: new Date().toISOString() });
      console.log('[Firestore] globalSync: inventory catalog revision applied');
    } catch (e) {
      console.warn('[Firestore] inventory catalog revision failed:', e);
    }
  }

  async globalSync(defaults: {
    users: User[],
    templates: ChecklistTemplate[],
    curriculum: TrainingModule[],
    manual: ManualSection[],
    recipes: Recipe[],
    inventorySeed?: Record<string, InventoryItem[]>
  }, opts?: { light?: boolean }): Promise<{
    users: User[],
    submissions: ChecklistSubmission[],
    progress: UserProgress[],
    templates?: ChecklistTemplate[],
    curriculum?: TrainingModule[],
    manual?: ManualSection[],
    recipes?: Recipe[],
  }> {
    // LIGHT sync: only the live operational data. Static content and the
    // one-time migrations are skipped — they run on full syncs (app load and
    // explicit user actions). This keeps the background heartbeat at ~4
    // Firestore reads instead of ~18, protecting the daily read quota.
    if (opts?.light) {
      const [users, submissions, progress] = await Promise.all([
        this.fetchUsers(defaults.users),
        this.fetchSubmissions(),
        this.fetchProgress(),
      ]);
      return { users, submissions, progress };
    }
    const [users, submissions, progress, templates, cloudCurriculum, manual, recipes, cloudVersion] = await Promise.all([
      this.fetchUsers(defaults.users),
      this.fetchSubmissions(),
      this.fetchProgress(),
      this.remoteGet(DOC_KEYS.TEMPLATES, defaults.templates),
      this.remoteGet(DOC_KEYS.CURRICULUM, defaults.curriculum),
      this.remoteGet(DOC_KEYS.MANUAL, defaults.manual),
      this.remoteGet(DOC_KEYS.RECIPES, defaults.recipes),
      this.remoteGet(DOC_KEYS.CURRICULUM_VERSION, 0)
    ]);

    // Check if we need to force update due to version change
    const needsVersionUpdate = cloudVersion < CURRICULUM_VERSION;
    if (needsVersionUpdate) {
      console.log(`[Firestore] globalSync: Curriculum version updated (${cloudVersion} → ${CURRICULUM_VERSION}), forcing full refresh`);
    }

    // DATA LOSS PREVENTION: if cloud curriculum is empty but the populated
    // marker is set, assume it's a transient read failure and DO NOT push
    // defaults back. Same pattern that was wiping inventory pars.
    const CURRICULUM_POPULATED_KEY = 'curriculumPopulated';
    const curriculumPopulated = await this.remoteGet<{ populated: boolean }>(CURRICULUM_POPULATED_KEY, { populated: false });
    if (cloudCurriculum.length > 0 && !curriculumPopulated.populated) {
      this.remoteSet(CURRICULUM_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }
    if (cloudCurriculum.length === 0 && curriculumPopulated.populated) {
      console.warn('[Firestore] globalSync: Curriculum read empty but marker set — REFUSING to write defaults');
      return { users, submissions, progress, templates, curriculum: cloudCurriculum, manual, recipes };
    }

    // Merge new modules from defaults that don't exist in cloud
    // This ensures new modules added to mockData.ts appear in the app
    const cloudModuleIds = new Set(cloudCurriculum.map((m: TrainingModule) => m.id));
    const newModules = defaults.curriculum.filter(m => !cloudModuleIds.has(m.id));

    // Update existing modules if:
    // 1. Version changed (force update all)
    // 2. Default has more lessons
    // 3. Lesson properties changed (type, videoUrl, title)
    const updatedModules = cloudCurriculum.map((cloudModule: TrainingModule) => {
      const defaultModule = defaults.curriculum.find(m => m.id === cloudModule.id);

      if (!defaultModule) return cloudModule;

      // Force update if version changed
      if (needsVersionUpdate) {
        console.log(`[Firestore] globalSync: Force updating module ${cloudModule.id} due to version change`);
        return defaultModule;
      }

      // Update if default has more lessons
      if (defaultModule.lessons.length > cloudModule.lessons.length) {
        console.log(`[Firestore] globalSync: Updating module ${cloudModule.id} with new lessons`);
        return defaultModule;
      }

      // Check if any lesson properties changed
      const hasLessonChanges = defaultModule.lessons.some((defaultLesson, idx) => {
        const cloudLesson = cloudModule.lessons[idx];
        if (!cloudLesson) return true; // New lesson added

        // Check critical properties that affect display
        return defaultLesson.type !== cloudLesson.type ||
               defaultLesson.videoUrl !== cloudLesson.videoUrl ||
               defaultLesson.title !== cloudLesson.title;
      });

      if (hasLessonChanges) {
        console.log(`[Firestore] globalSync: Updating module ${cloudModule.id} - lesson properties changed`);
        return defaultModule;
      }

      return cloudModule;
    });

    let curriculum = updatedModules;
    let needsCurriculumUpdate = false;

    if (newModules.length > 0) {
      console.log(`[Firestore] globalSync: Found ${newModules.length} new curriculum module(s), merging...`);
      curriculum = [...updatedModules, ...newModules];
      needsCurriculumUpdate = true;
    }

    // Check if any modules were updated
    const modulesUpdated = updatedModules.some((module, idx) => module !== cloudCurriculum[idx]);
    if (modulesUpdated) {
      needsCurriculumUpdate = true;
    }

    // Winter 2026 syrup brands (Daniel, Nov 12). Text only — does not bump curriculum version.
    const brandedCurriculum = correctWinterCurriculum(curriculum);
    if (brandedCurriculum.mutated) {
      console.log('[Firestore] globalSync: Corrected winter syrup brands in Academy text');
      curriculum = brandedCurriculum.modules;
      needsCurriculumUpdate = true;
    }

    // Thu Dec 31, 2026 drinks. Append-only on Module 14; rename the old Champagne name.
    const dec31Academy = appendDec31DrinksToCurriculum(curriculum);
    if (dec31Academy.mutated) {
      console.log('[Firestore] globalSync: Appended Dec 31 drinks to Academy menu reference');
      curriculum = dec31Academy.modules;
      needsCurriculumUpdate = true;
    }

    // Save curriculum and version if changes detected
    if (needsCurriculumUpdate || needsVersionUpdate) {
      console.log(`[Firestore] globalSync: Saving updated curriculum to Firebase`);
      await Promise.all([
        this.remoteSet(DOC_KEYS.CURRICULUM, curriculum),
        this.remoteSet(DOC_KEYS.CURRICULUM_VERSION, CURRICULUM_VERSION)
      ]);
    }

    // DATA LOSS PREVENTION: if cloud recipes is empty but the populated
    // marker is set, assume transient read failure — don't write defaults.
    const RECIPES_POPULATED_KEY = 'recipesPopulated';
    const recipesPopulated = await this.remoteGet<{ populated: boolean }>(RECIPES_POPULATED_KEY, { populated: false });
    if (recipes.length > 0 && !recipesPopulated.populated) {
      this.remoteSet(RECIPES_POPULATED_KEY, { populated: true, at: new Date().toISOString() });
    }

    // Content version: Ops Manual / Recipe Book refresh. v7+ patches
    // leftover/waste close into live §12 / §14 / §16 only — never wipe
    // a live Recipe Book or other manual sections managers have edited.
    let finalManual = manual;
    let mergedRecipes = recipes;
    const cloudContentVersion = await this.remoteGet<number>('content_version', 0);
    if (cloudContentVersion < CONTENT_DEFAULTS_VERSION) {
      if (Array.isArray(manual) && manual.length > 0) {
        // v7: replace §12 / §14 / §16 from seed (only for clouds still below 7).
        // v8: append-only taco reheat standard to live §12 — never replaces text.
        let patched = cloudContentVersion < 7
          ? patchFoodCloseManualSections(manual, defaults.manual)
          : manual;
        patched = appendTacoReheatToManual(patched).next;
        finalManual = patched;
        console.log(`[Firestore] globalSync: Content version ${cloudContentVersion} → ${CONTENT_DEFAULTS_VERSION}, patched Ops Manual`);
        await Promise.all([
          this.remoteSet(DOC_KEYS.MANUAL, finalManual),
          this.remoteSet('content_version', CONTENT_DEFAULTS_VERSION),
        ]);
      } else {
        console.warn('[Firestore] globalSync: Manual read empty — REFUSING to seed food-close sections');
      }
    } else {
      // Merge-by-id: append seed recipes missing in cloud. Never overwrite existing cards.
      const refuseEmptyRecipes = recipes.length === 0 && recipesPopulated.populated;
      if (refuseEmptyRecipes) {
        console.warn('[Firestore] globalSync: Recipes read empty but marker set — REFUSING to write defaults');
      } else {
        const cloudRecipeIds = new Set(recipes.map((r: Recipe) => r.id));
        const newRecipes = defaults.recipes.filter(r => !cloudRecipeIds.has(r.id));
        let next = recipes;
        let recipesMutated = false;
        if (newRecipes.length > 0) {
          console.log(`[Firestore] globalSync: Found ${newRecipes.length} new recipe(s), merging...`);
          next = [...recipes, ...newRecipes];
          recipesMutated = true;
        }
        const flavored = appendFallAvailableFlavors(next);
        if (flavored.mutated) {
          console.log('[Firestore] globalSync: Appended fall flavors to Available Flavors (existing card otherwise unchanged)');
          next = flavored.recipes;
          recipesMutated = true;
        }
        mergedRecipes = next;
        if (recipesMutated) {
          await this.remoteSet(DOC_KEYS.RECIPES, mergedRecipes);
        }
      }
    }

    // Append-only Dec 31 drinks on the live manual. Does not bump content version
    // and does not replace manager-edited sections.
    if (Array.isArray(finalManual) && finalManual.length > 0) {
      const dec31Manual = appendDec31DrinksToManual(finalManual);
      if (dec31Manual.mutated) {
        console.log('[Firestore] globalSync: Appended Dec 31 drinks to Ops Manual §5 / §7');
        finalManual = dec31Manual.next;
        await this.remoteSet(DOC_KEYS.MANUAL, finalManual);
      }
    }

    // Winter syrup brand text, plus a TODO on an SF Peppermint Mocha card.
    // Does not invent a peppermint syrup. No-op when the card is absent.
    if (mergedRecipes.length > 0) {
      const brandedRecipes = correctWinterRecipes(mergedRecipes);
      if (brandedRecipes.mutated) {
        console.log('[Firestore] globalSync: Corrected winter syrup brands in recipes');
        mergedRecipes = brandedRecipes.recipes;
        await this.remoteSet(DOC_KEYS.RECIPES, mergedRecipes);
      }
      const launched = appendDec31Recipes(mergedRecipes, defaults.recipes);
      if (launched.mutated) {
        console.log('[Firestore] globalSync: Appended Dec 31 drink recipes (existing cards unchanged)');
        mergedRecipes = launched.recipes;
        await this.remoteSet(DOC_KEYS.RECIPES, mergedRecipes);
      }
    }

    // Seed inventory items per store if cloud is empty
    if (defaults.inventorySeed) {
      const seedPromises: Promise<void>[] = [];
      for (const [storeId, seedItems] of Object.entries(defaults.inventorySeed)) {
        seedPromises.push((async () => {
          const seedMarkerKey = `inventorySeeded-${storeId}`;
          const seedMarker = await this.remoteGet<{ seeded: boolean }>(seedMarkerKey, { seeded: false });
          const existing = await this.fetchInventoryItems(storeId);

          // If the store has any data, mark it as seeded so future transient
          // empty reads can't trigger a re-seed.
          if (existing.length > 0 && !seedMarker.seeded) {
            await this.remoteSet(seedMarkerKey, { seeded: true, at: new Date().toISOString() });
          }

          // DATA LOSS PREVENTION: never re-seed a store that has previously
          // been seeded, even if the current read returns empty. Empty reads
          // are usually transient network/init failures, not real data loss.
          if (existing.length === 0 && seedMarker.seeded) {
            console.warn(`[Firestore] globalSync: ${storeId} inventory read empty but marker set — REFUSING to re-seed`);
            return;
          }

          if (existing.length === 0 && seedItems.length > 0) {
            console.log(`[Firestore] globalSync: Seeding ${seedItems.length} inventory items for ${storeId} (first time)`);
            await this.pushInventoryItems(storeId, seedItems);
            await this.remoteSet(seedMarkerKey, { seeded: true, at: new Date().toISOString() });
            return;
          }

          // Idempotent vendor migration: Oak Farms → Costco for milk/cream,
          // deactivate Ice Cream Base, add Frappe Powder and Sweet Cream.
          const oakFarmsToCostco = new Set([
            'inv-dairy-whole', 'inv-dairy-2pct', 'inv-dairy-halfhalf', 'inv-dairy-heavy',
          ]);
          let mutated = false;
          let migrated = existing.map(item => {
            if (oakFarmsToCostco.has(item.id) && item.vendor === 'Oak Farms') {
              mutated = true;
              const { brand, ...rest } = item;
              return { ...rest, vendor: 'Costco' };
            }
            if (item.id === 'inv-dairy-icecream' && item.active !== false) {
              mutated = true;
              return { ...item, active: false };
            }
            if (item.id === 'inv-syrup-macadamia' && item.brand !== '1883') {
              mutated = true;
              return { ...item, name: 'Macadamia Nut (1883)', brand: '1883' };
            }
            if (item.id === 'inv-sparkling-lacroix' && item.active !== false) {
              mutated = true;
              return { ...item, active: false };
            }
            return item;
          });

          const seedById = new Map(seedItems.map(s => [s.id, s]));
          // Items with explicit par overrides on creation (applies to both stores).
          const newItemParOverrides: Record<string, number> = {
            'inv-syrup-cupcake': 4,
          };
          for (const newId of ['inv-dairy-sweetcream', 'inv-syrup-macadamia', 'inv-seasonal-coconut-shavings', 'inv-syrup-cupcake', 'inv-seasonal-pumpkin-spice', 'inv-seasonal-pumpkin-spice-zero', 'inv-sauce-pumpkin-pie', 'inv-cup-carriers', 'inv-seasonal-shortbread-torani', 'inv-seasonal-gingerbread-1883', 'inv-seasonal-brown-butter-toffee', 'inv-seasonal-cranberry', 'inv-sauce-sf-dark-chocolate', 'inv-seasonal-candy-cane', 'inv-seasonal-holiday-sprinkles', 'inv-seasonal-cinnamon-sugar']) {
            if (!migrated.some(i => i.id === newId)) {
              const fromSeed = seedById.get(newId);
              if (fromSeed) {
                mutated = true;
                const parOverride = newItemParOverrides[newId];
                migrated.push({
                  ...fromSeed,
                  par: parOverride !== undefined ? parOverride : fromSeed.par,
                  sortOrder: migrated.length,
                });
              }
            }
          }

          // Winter 2026 pars/vendors/units (Owen, Oct 30). Saved store data
          // overrides seed defaults, so apply once per store behind a marker.
          // Same pars for both stores. New winter items are only raised from 0
          // (a par a manager already set is kept); the two core Hollinder sauces get +1.
          // 'inv-sauce-dark-chocolate' (PR #66) duplicated 'Chocolate (Hollinder)'
          // (TSB has one Hollander chocolate: HOL-SAU-DARCHO-64oz); deactivate it
          // instead of deleting so any saved counts stay intact.
          const winterParsKey = `winterPars2026-${storeId}`;
          const winterMarker = await this.remoteGet<{ done: boolean }>(winterParsKey, { done: false });
          let winterApplied = false;
          if (!winterMarker.done) {
            const WINTER_SET: Record<string, number> = {
              'inv-seasonal-peppermint': 3, 'inv-seasonal-gingerbread-1883': 2,
              'inv-sauce-sf-dark-chocolate': 1,
              'inv-seasonal-shortbread-torani': 1,
              'inv-seasonal-brown-butter-toffee': 1, 'inv-seasonal-cranberry': 1,
              'inv-seasonal-orange-torani': 1, 'inv-dairy-white-choc-sweetcream': 1,
              'inv-seasonal-candy-cane': 1, 'inv-seasonal-holiday-sprinkles': 1,
              'inv-seasonal-cinnamon-sugar': 1,
            };
            const WINTER_ADD: Record<string, number> = { 'inv-sauce-chocolate': 1, 'inv-sauce-whitechoc': 1 };
            const WINTER_META: Record<string, Partial<InventoryItem>> = {
              'inv-seasonal-candy-cane': { name: 'Crushed Candy Cane (2 lb bag)', vendor: 'Amazon', unit: 'bags' },
              'inv-seasonal-holiday-sprinkles': { vendor: 'H-E-B', unit: 'shakers' },
              'inv-seasonal-cinnamon-sugar': { unit: 'quarts' },
              'inv-dairy-white-choc-sweetcream': { unit: 'quarts' },
            };
            for (let k = 0; k < migrated.length; k++) {
              const item = migrated[k];
              let next = { ...item, ...(WINTER_META[item.id] || {}) };
              if (WINTER_SET[item.id] !== undefined && (item.id === 'inv-seasonal-peppermint' || !item.par)) next.par = WINTER_SET[item.id];
              if (WINTER_ADD[item.id] !== undefined) next.par = (item.par || 0) + WINTER_ADD[item.id];
              if (item.id === 'inv-sauce-dark-chocolate') next.active = false;
              if (JSON.stringify(next) !== JSON.stringify(item)) { migrated[k] = next; mutated = true; }
            }
            winterApplied = true;
          }

          // Daniel Nov 12: rename SF dark chocolate to 1883, fold Torani Cupcake
          // into Monin Cupcake, fold Monin Gingerbread into 1883, drop Torani SF Peppermint.
          // Runs every sync until the stored rows match, including after winterPars2026 is done.
          const brandFix = correctWinterInventory(migrated);
          if (brandFix.mutated) {
            migrated = brandFix.items;
            mutated = true;
          }

          if (mutated) {
            console.log(`[Firestore] globalSync: Applying inventory vendor migration for ${storeId}`);
            await this.pushInventoryItems(storeId, migrated);
          }

          // Counts are a separate doc, keyed by item id. Move or drop the old ids
          // even when the item rows were corrected on a previous sync.
          // Skip an empty read so a transient failure cannot wipe the count history.
          try {
            const storedCounts = await this.fetchInventoryCounts(storeId);
            if (storedCounts.length > 0) {
              const remappedCounts = remapWinterInventoryCounts(storedCounts);
              if (remappedCounts.mutated) {
                console.log(`[Firestore] globalSync: Remapped winter syrup count keys for ${storeId}`);
                await this.remoteSet(this.inventoryCountsKey(storeId), remappedCounts.counts);
              }
            }
          } catch (e) {
            console.warn(`[Firestore] globalSync: Winter syrup count remap failed for ${storeId}:`, e);
          }
          if (winterApplied) {
            await this.remoteSet(winterParsKey, { done: true, at: new Date().toISOString() });
          }
        })());
      }
      await Promise.all(seedPromises);

      // Re-sort items to match the canonical seed order (groups Monin / 1883).
      // Fires once per store when any item's sortOrder doesn't match the seed.
      const seedOrder = new Map(
        Object.values(defaults.inventorySeed || {})[0]?.map((s: InventoryItem, idx: number) => [s.id, idx]) || []
      );
      if (seedOrder.size > 0) {
        for (const [storeId] of Object.entries(defaults.inventorySeed || {})) {
          try {
            const items = await this.fetchInventoryItems(storeId);
            const needsReorder = items.some(i => seedOrder.has(i.id) && i.sortOrder !== seedOrder.get(i.id));
            if (needsReorder) {
              const reordered = items.map(i => {
                const newOrder = seedOrder.get(i.id);
                return newOrder !== undefined ? { ...i, sortOrder: newOrder } : i;
              });
              await this.pushInventoryItems(storeId, reordered);
              console.log(`[Firestore] globalSync: Re-sorted inventory for ${storeId}`);
            }
          } catch (e) {
            console.warn(`[Firestore] globalSync: Inventory re-sort failed for ${storeId}:`, e);
          }
        }
      }

      // EMERGENCY RESTORE v3: copy Prosper's live pars to Little Elm, then
      // apply the Elm-specific overrides. Guarded by a Firestore marker so
      // it runs exactly once per deploy of this bootstrap version.
      const ELM_PAR_BOOTSTRAP_KEY = 'inventoryBootstrap-store-elm-v3';
      try {
        const bootstrap = await this.remoteGet<{ done: boolean }>(ELM_PAR_BOOTSTRAP_KEY, { done: false });
        if (!bootstrap.done) {
          const elmItems = await this.fetchInventoryItems('store-elm');
          const prosperItems = await this.fetchInventoryItems('store-prosper');
          if (elmItems.length > 0 && prosperItems.length > 0) {
            const prosperPars = new Map(prosperItems.map(i => [i.id, i.par]));
            const ELM_OVERRIDES: Record<string, number> = {
              'inv-seasonal-coconut-shavings': 1,
              'inv-coffee-southern': 6,
              'inv-dairy-whole': 32,
              'inv-dairy-2pct': 14,
              'inv-dairy-halfhalf': 14,
              'inv-dairy-heavy': 4,
              'inv-tea-matcha': 3,
              'inv-dairy-sweetcream': 4,
            };
            const updated = elmItems.map(item => {
              const override = ELM_OVERRIDES[item.id];
              if (override !== undefined) return { ...item, par: override };
              const prosperPar = prosperPars.get(item.id);
              if (prosperPar && prosperPar > 0) return { ...item, par: prosperPar };
              return item;
            });
            const pushed = await this.pushInventoryItems('store-elm', updated);
            if (pushed) {
              await this.remoteSet(ELM_PAR_BOOTSTRAP_KEY, { done: true, at: new Date().toISOString() });
              console.log('[Firestore] globalSync: Little Elm pars bootstrapped from Prosper + overrides');
            }
          }
        }
      } catch (e) {
        console.warn('[Firestore] globalSync: Elm par bootstrap v3 failed:', e);
      }

      // April Little Elm copy. The Dec 2026 par sheet replaces it. Once that
      // marker is set, do not copy Prosper pars or re-apply the old overrides
      // (they would raise dormant items back off zero).
      const parSheetMarker = await this.remoteGet<{ done: boolean }>(PAR_SHEET_DEC_2026_KEY, { done: false });
      try {
        if (!parSheetMarker.done) {
          let elmItems = await this.fetchInventoryItems('store-elm');
          if (elmItems.length > 0 && elmItems.every(i => !i.par || i.par === 0)) {
            const prosperItems = await this.fetchInventoryItems('store-prosper');
            if (prosperItems.length > 0) {
              const prosperPars = new Map(prosperItems.map(i => [i.id, i.par]));
              elmItems = elmItems.map(item => {
                const prosperPar = prosperPars.get(item.id);
                return prosperPar ? { ...item, par: prosperPar } : item;
              });
              await this.pushInventoryItems('store-elm', elmItems);
              console.log(`[Firestore] globalSync: Copied Prosper par values to Little Elm (${prosperItems.length} items)`);
            }
          }

          // One-time Little Elm par overrides. Each only fires when the current
          // par matches the "from" value (Prosper default or 0), so manual
          // in-app edits are never clobbered.
          const elmOverrides = [
            { id: 'inv-seasonal-coconut-shavings', from: 0, to: 1 },
            { id: 'inv-coffee-southern', from: 5, to: 6 },
            { id: 'inv-dairy-whole', from: 0, to: 32 },
            { id: 'inv-dairy-2pct', from: 0, to: 14 },
            { id: 'inv-dairy-halfhalf', from: 0, to: 14 },
            { id: 'inv-dairy-heavy', from: 0, to: 4 },
            { id: 'inv-tea-matcha', from: 2, to: 3 },
            { id: 'inv-dairy-sweetcream', from: 0, to: 4 },
          ];
          const overrideMap = new Map(elmOverrides.map(o => [o.id, o]));
          let elmMutated = false;
          const elmUpdated = elmItems.map(item => {
            const o = overrideMap.get(item.id);
            if (o && (item.par === o.from || (!item.par && o.from === 0))) {
              elmMutated = true;
              return { ...item, par: o.to };
            }
            return item;
          });
          if (elmMutated) {
            await this.pushInventoryItems('store-elm', elmUpdated);
            console.log('[Firestore] globalSync: Applied Little Elm par overrides');
        }
        }
      } catch (e) {
        console.warn('[Firestore] globalSync: Little Elm par migration failed:', e);
      }
      await this.ensureParSheetDec2026();
      await this.ensureInventoryCatalog();
    }

    // Additive: leftover/waste + Toast starting-qty tasks on live checklists.
    // Live Firestore templates already differ from seed — append only.
    let syncedTemplates = templates;
    if (Array.isArray(templates) && templates.length > 0) {
      syncedTemplates = await this.ensureProsperMidshiftFromElm(syncedTemplates);
      syncedTemplates = await this.ensureProsperPhotosRestored(syncedTemplates);
      void this.migrateInlineProgressFiles();
      void this.restoreOct6to12Submissions();
      void this.ensureOffboardedUsers();
      const patched = applyFoodCloseTemplatePatch(syncedTemplates);
      syncedTemplates = patched.next;
      if (patched.mutated) {
        console.log('[Firestore] globalSync: Added food leftover/waste + Toast starting-qty tasks to checklists');
        await this.remoteSet(DOC_KEYS.TEMPLATES, syncedTemplates);
      }
    }

    return { users, submissions, progress, templates: syncedTemplates, curriculum, manual: finalManual, recipes: mergedRecipes };
  }
}

export const db = new CloudAPI();
