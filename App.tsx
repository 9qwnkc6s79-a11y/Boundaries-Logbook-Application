import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { User, UserRole, UserProgress, ChecklistSubmission, ChecklistTemplate, Store, TrainingModule, ManualSection, Recipe, ToastSalesData, ToastTimeEntry, Organization, ToastSyncEmployee, InventoryItem, InventoryCount } from './types';
import { TRAINING_CURRICULUM, CHECKLIST_TEMPLATES, MOCK_USERS, MOCK_STORES, BOUNDARIES_MANUAL, BOUNDARIES_RECIPES } from './data/mockData';
import { SEED_INVENTORY } from './data/inventoryItems';
import { db } from './services/db';
import Layout from './components/Layout';
import TrainingView from './components/TrainingView';
import OpsView from './components/OpsView';
import ManagerHub from './components/ManagerHub';
import StaffDashboard from './components/StaffDashboard';
import RecipeBook from './components/RecipeBook';
import InventoryView from './components/InventoryView';
import Login from './components/Login';
import Onboarding, { OnboardingData } from './components/Onboarding';
import { getStarterPack } from './data/starterPacks';
import { GoogleGenAI } from "@google/genai";
import { hashPassword, verifyPassword, isHashed } from './utils/passwordUtils';
import { isFirebaseAuthEnabled } from './utils/authMode';
import { hasFirebaseSession, provisionFirebaseAuth, signInWithFirebaseEmail, signOutFirebase, whenFirebaseReady } from './services/firebaseAuth';
import { bindCameraSessionUser, clearCameraSession, ensureCameraSession, mintCameraSession } from './services/cameraClient';
import { countQueuedUploads, forgetUploaded, rememberFailedUpload, uploadsDue } from './services/uploadQueue';
import { replaceDataUrl } from './utils/uploadQueue';
import { storeRosterUsers } from './utils/performanceReviews';
import { buildToastSyncedUser, decideToastRosterSync } from './utils/toastRosterSync';
import { findExistingSubmissionForSave, keepTaskResultsForTemplate, shouldReplaceLocalSubmissions, shouldReplaceLocalTemplates } from './utils/logbookSubmitGuard';
import { mergePendingProgress } from './utils/progressUploads';
import { Lock, ShieldCheck } from 'lucide-react';

const APP_VERSION = '3.6.0';

const ForcePasswordChange: React.FC<{
  userName: string;
  onSubmit: (newPassword: string) => Promise<void>;
  primaryColor: string;
}> = ({ userName, onSubmit, primaryColor }) => {
  const [newPass, setNewPass] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPass.length < 6) { setError('Password must be at least 6 characters.'); return; }
    if (newPass !== confirmPass) { setError('Passwords do not match.'); return; }
    setLoading(true);
    try {
      await onSubmit(newPass);
    } catch {
      setError('Failed to update password. Please try again.');
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-6 text-white" style={{ backgroundColor: primaryColor }}>
      <div className="max-w-md w-full">
        <div className="text-center mb-8">
          <div className="inline-flex p-4 rounded-xl bg-white mb-6 shadow-lg">
            <ShieldCheck size={36} style={{ color: primaryColor }} />
          </div>
          <h1 className="text-3xl font-black uppercase tracking-tight mb-2">Password Update Required</h1>
          <p className="text-blue-200 text-sm font-medium">Welcome, {userName}! Please set a new password to continue.</p>
        </div>
        <form onSubmit={handleSubmit} className="bg-white rounded-xl p-6 sm:p-8 shadow-lg text-[#0F2B3C] space-y-5">
          {error && <div className="bg-red-50 text-red-600 p-3 rounded-lg text-xs font-bold border border-red-100">{error}</div>}
          <div>
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest ml-1 mb-2 block">New Password</label>
            <div className="relative group">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-300 group-focus-within:text-blue-900 transition-colors" size={18} />
              <input type="password" required value={newPass} onChange={e => setNewPass(e.target.value)}
                className="w-full bg-neutral-50 border border-neutral-100 rounded-lg pl-12 pr-4 py-4 focus:bg-white focus:ring-4 focus:ring-blue-900/10 focus:border-blue-900 transition-all outline-none font-medium"
                placeholder="New password" />
            </div>
          </div>
          <div>
            <label className="text-[10px] font-black text-neutral-400 uppercase tracking-widest ml-1 mb-2 block">Confirm Password</label>
            <div className="relative group">
              <Lock className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-300 group-focus-within:text-blue-900 transition-colors" size={18} />
              <input type="password" required value={confirmPass} onChange={e => setConfirmPass(e.target.value)}
                className="w-full bg-neutral-50 border border-neutral-100 rounded-lg pl-12 pr-4 py-4 focus:bg-white focus:ring-4 focus:ring-blue-900/10 focus:border-blue-900 transition-all outline-none font-medium"
                placeholder="Confirm new password" />
            </div>
          </div>
          <button type="submit" disabled={loading}
            className="w-full text-white font-black py-3.5 rounded-lg active:scale-[0.98] transition-all flex items-center justify-center gap-3 shadow-md disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}>
            {loading ? 'Updating...' : 'Set New Password'}
          </button>
        </form>
      </div>
    </div>
  );
};

const DEFAULT_ORG_ID = 'org-boundaries';
const SESSION_STORAGE_KEY = 'boundaries_session_email';

// Default Boundaries Coffee organization
const DEFAULT_ORG: Organization = {
  id: DEFAULT_ORG_ID,
  name: 'BOUNDARIES',
  primaryColor: '#0F2B3C',
  accentColor: '#C77B3C',
  stores: MOCK_STORES,
  createdAt: new Date().toISOString(),
};

// Sort modules by their "Module N" title number so the academy always
// displays in curriculum order regardless of the cloud array's historical
// append order. Unnumbered modules (exams) sort last, keeping their
// relative order.
function sortCurriculum(modules: TrainingModule[]): TrainingModule[] {
  const num = (m: TrainingModule) => {
    const match = m.title.match(/Module\s+(\d+)/i);
    return match ? parseInt(match[1], 10) : 999;
  };
  return [...modules].sort((a, b) => num(a) - num(b));
}

// Apply org theme to CSS custom properties
function applyOrgTheme(org: Organization | null) {
  const root = document.documentElement;
  const primary = org?.primaryColor || '#0F2B3C';
  const accent = org?.accentColor || '#C77B3C';
  root.style.setProperty('--primary', primary);
  root.style.setProperty('--accent', accent);
}

const App: React.FC = () => {
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [activeTab, setActiveTab] = useState('training');
  const [currentStoreId, setCurrentStoreId] = useState<string>(MOCK_STORES[0].id);
  const [currentOrg, setCurrentOrg] = useState<Organization | null>(null);
  const [onboardingMode, setOnboardingMode] = useState(false);
  const [forcePasswordChangeUser, setForcePasswordChangeUser] = useState<User | null>(null);

  // System States
  const [isSyncing, setIsSyncing] = useState(false);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingUploads, setPendingUploads] = useState(0);

  // Toast POS Data (for sidebar widgets)
  const [toastSales, setToastSales] = useState<ToastSalesData | null>(null);
  const [toastClockedIn, setToastClockedIn] = useState<ToastTimeEntry[]>([]);
  const [salesComparison, setSalesComparison] = useState<{
    salesDiff: number;
    salesPercent: number;
    ordersDiff: number;
    ordersPercent: number;
  } | null>(null);

  // Persistent App Context (Shared with Team)
  const [allUsers, setAllUsers] = useState<User[]>([]);
  const [progress, setProgress] = useState<UserProgress[]>([]);
  const [submissions, setSubmissions] = useState<ChecklistSubmission[]>([]);
  const [templates, setTemplates] = useState<ChecklistTemplate[]>([]);
  const [curriculum, setCurriculum] = useState<TrainingModule[]>([]);
  const [manual, setManual] = useState<ManualSection[]>([]);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [inventoryReload, setInventoryReload] = useState(0);
  const [inventoryCounts, setInventoryCounts] = useState<InventoryCount[]>([]);

  // Track the last time we updated a submission locally to avoid the "sync overwrite flicker"
  const lastSubmissionUpdateRef = useRef<number>(0);
  // Lesson completions saved locally but not yet confirmed in the cloud.
  const pendingProgressRef = useRef<UserProgress[]>([]);

  // Initialize org on first load
  const initOrg = useCallback(async () => {
    // Load the Boundaries org, retrying on transient failures.
    //
    // CRITICAL: a failed/empty read must NEVER be treated as "org doesn't
    // exist". The old code re-created the org and re-ran the appData
    // migration whenever fetchOrg returned null — including on flaky
    // network reads — which wholesale-reverted users and progress to an
    // ancient snapshot. That was the root cause of the recurring account
    // wipes and the 2026-08-03 total-lockout incident.
    let org: Organization | null = null;
    for (let attempt = 0; attempt < 3 && !org; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 1000 * attempt));
      org = await db.fetchOrg(DEFAULT_ORG_ID);
    }
    if (!org) {
      // Proceed with in-memory defaults only. NO writes, NO migration —
      // the next successful sync will pick up the real org config.
      console.warn('[App] Org config unavailable after retries — using in-memory defaults WITHOUT writing.');
      org = { ...DEFAULT_ORG, stores: MOCK_STORES };
    }
    db.setOrg(org.id);
    setCurrentOrg(org);
    applyOrgTheme(org);
    return org;
  }, []);

  const performCloudSync = useCallback(async (background = false) => {
    if (!background) setIsSyncing(true);
    try {
      // Background heartbeats do a LIGHT sync (users/submissions/progress
      // only). Full syncs — with static content (curriculum, manual,
      // recipes, templates) and one-time migrations — run on load and on
      // explicit user actions. This cut Firestore reads ~6x per tick; the
      // old every-tick full sync was exhausting the daily read quota, which
      // made reads return empty and the app appear to "lose" progress.
      const data = await db.globalSync({
        users: MOCK_USERS,
        templates: CHECKLIST_TEMPLATES,
        curriculum: TRAINING_CURRICULUM,
        manual: BOUNDARIES_MANUAL,
        recipes: BOUNDARIES_RECIPES,
        inventorySeed: SEED_INVENTORY
      }, { light: background });

      // Never blank state on a failed/empty read — keep what we have.
      if (data.users && data.users.length > 0) setAllUsers(data.users);

      // OPTIMISTIC UI PROTECTION:
      // If we recently updated a submission, don't overwrite the state with
      // potentially stale data from the server for 7 seconds.
      // Never apply an empty cloud list — [] is truthy and a quota flake
      // would blank the in-memory logbook. Same rule as users/progress.
      if (
        shouldReplaceLocalSubmissions(data.submissions) &&
        Date.now() - lastSubmissionUpdateRef.current > 7000
      ) {
        setSubmissions(data.submissions);
      }

      // Progress: only overwrite state when the read returned something, or
      // when we have nothing yet. A transient empty read must not make
      // completed training vanish from the screen.
      if (data.progress && data.progress.length > 0) {
        // Keep locally-completed lessons on screen until the cloud has them.
        setProgress(mergePendingProgress(data.progress, pendingProgressRef.current));
      }
      if (shouldReplaceLocalTemplates(data.templates)) setTemplates(data.templates!);
      if (data.curriculum) setCurriculum(sortCurriculum(data.curriculum));
      if (data.manual) setManual(data.manual);
      if (data.recipes) setRecipes(data.recipes);
      if (!background) setInventoryReload(version => version + 1);

      return data;
    } catch (err) {
      console.error("Cloud Sync Error:", err);
      return null;
    } finally {
      setIsSyncing(false);
      setIsInitialLoading(false);
    }
  }, []);

  useEffect(() => {
    const init = async () => {
      await initOrg();
      const syncResult = await performCloudSync();

      // Restore session from localStorage if exists.
      // With Firebase Auth enabled, a saved email is not enough: rules will
      // require a token once enforcement is on. Staff type their password
      // once. The saved email is left in place so turning the flag back off
      // restores the previous session.
      if (isFirebaseAuthEnabled()) {
        await whenFirebaseReady();
      }
      const savedEmail = localStorage.getItem(SESSION_STORAGE_KEY);
      const firebaseGate = isFirebaseAuthEnabled() && typeof (window as any).firebase !== 'undefined' && typeof (window as any).firebase.auth === 'function';
      if (firebaseGate && !hasFirebaseSession()) {
        console.log('[Auth] Firebase auth is on. Enter your password once to refresh this session.');
      } else if (savedEmail && syncResult?.users) {
        const savedUser = syncResult.users.find(
          (u: User) => u.email.toLowerCase() === savedEmail.toLowerCase()
        );
        if (savedUser && savedUser.active !== false) {
          console.log('[Auth] Restored session for:', savedUser.email);
          setCurrentUser(savedUser);
        } else if (savedUser && savedUser.active === false) {
          // Explicitly deactivated — clear the session
          localStorage.removeItem(SESSION_STORAGE_KEY);
          clearCameraSession();
        } else {
          // User not found in this sync. Do NOT clear the session — a flaky
          // or partial users read used to log people out here. Keep the
          // session; they'll be restored on the next successful sync.
          console.warn('[Auth] Saved session user not in sync result; keeping session for retry:', savedEmail);
        }
      }
    };
    init();
  }, [performCloudSync, initOrg]);

  // Sync heartbeat. Was 4 seconds with a FULL sync (~18 Firestore reads per
  // tick), which burned through the daily read quota by mid-day — reads then
  // returned empty and the app appeared to lose logins and training
  // progress. Now a light sync every 30 seconds (~4 reads).
  useEffect(() => {
    if (!currentUser) return;
    const heartbeat = setInterval(() => {
      performCloudSync(true);
    }, 30000);
    return () => clearInterval(heartbeat);
  }, [currentUser, performCloudSync]);

  // Photos Storage rejected stay on this device and retry. A failed attempt
  // is recorded again by uploadPhoto, with a later nextAttemptAt.
  useEffect(() => {
    let stopped = false;
    const tick = async () => {
      try {
        const due = await uploadsDue();
        for (const item of due) {
          try {
            const url = await db.uploadPhoto(item.dataUrl, item.storagePath);
            await forgetUploaded(item.storagePath);
            try {
              const all = await db.fetchSubmissions();
              for (const sub of all) {
                const next = replaceDataUrl(sub, item.dataUrl, url);
                if (JSON.stringify(next) !== JSON.stringify(sub)) await db.pushSubmission(next);
              }
            } catch (replaceError) {
              await rememberFailedUpload({
                storagePath: item.storagePath,
                dataUrl: item.dataUrl,
                error: 'uploaded but the checklist was not updated',
              });
              console.warn('[Upload queue] checklist still has the inline photo', replaceError);
            }
          } catch (error) {
            console.warn('[Upload queue] retry failed; the photo stays queued', error);
          }
        }
      } finally {
        if (!stopped) setPendingUploads(await countQueuedUploads());
      }
    };
    void tick();
    const id = window.setInterval(() => { void tick(); }, 30_000);
    const onOnline = () => { void tick(); };
    window.addEventListener('online', onOnline);
    return () => {
      stopped = true;
      window.clearInterval(id);
      window.removeEventListener('online', onOnline);
    };
  }, []);

  // Toast offboard (active: false) should end an already-open session.
  useEffect(() => {
    if (!currentUser || allUsers.length === 0) return;
    const latest = allUsers.find(
      u => u.id === currentUser.id || u.email.toLowerCase() === currentUser.email.toLowerCase()
    );
    if (latest && latest.active === false) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      clearCameraSession();
      setCurrentUser(null);
    }
  }, [allUsers, currentUser]);

  // Listen for cross-tab storage changes
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key && e.key.includes('boundaries_cloud')) {
        performCloudSync(true);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [performCloudSync]);

  useEffect(() => {
    if (currentUser) {
      setCurrentStoreId(currentUser.storeId);
      if (currentUser.role === UserRole.TRAINEE) setActiveTab('training');
      else if (currentUser.role === UserRole.MANAGER || currentUser.role === UserRole.ADMIN) setActiveTab('manager');
      else setActiveTab('ops');
    }
  }, [currentUser]);

  // A restored login only has the email. Renew the camera session that login
  // already minted so the dashboard tiles do not ask for the password.
  useEffect(() => {
    if (!currentUser || (currentUser.role !== UserRole.MANAGER && currentUser.role !== UserRole.ADMIN)) return;
    void ensureCameraSession();
    const id = window.setInterval(() => { void ensureCameraSession(); }, 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [currentUser]);

  // Clear Toast POS data when switching stores to prevent showing wrong store's data
  useEffect(() => {
    console.log(`[App] Store changed to ${currentStoreId}, clearing Toast data`);
    setToastSales(null);
    setToastClockedIn([]);
    setSalesComparison(null); // Clear week-over-week comparison to prevent showing wrong store's data
  }, [currentStoreId]);

  // Fetch inventory for the current store whenever it changes
  useEffect(() => {
    const loadInventory = async () => {
      try {
        const [items, counts] = await Promise.all([
          db.fetchInventoryItems(currentStoreId),
          db.fetchInventoryCounts(currentStoreId)
        ]);
        setInventoryItems(items);
        setInventoryCounts(counts);
      } catch (e) {
        console.warn('[App] Failed to load inventory:', e);
      }
    };
    if (currentUser) loadInventory();
  }, [currentStoreId, currentUser, inventoryReload]);

  const effectiveUser = useMemo(() => {
    if (!currentUser) return null;
    const userProgress = progress.filter(p => p.userId === currentUser.id);
    const onboardingLessons = curriculum
      .filter(m => m.category === 'ONBOARDING')
      .flatMap(m => m.lessons);
    
    if (onboardingLessons.length === 0) return currentUser;
    const finishedCount = onboardingLessons.filter(l => 
      userProgress.some(p => p.lessonId === l.id && p.status === 'COMPLETED')
    ).length;

    if (currentUser.role === UserRole.TRAINEE && finishedCount === onboardingLessons.length) {
      return { ...currentUser, role: UserRole.TRAINER as any };
    }
    return currentUser;
  }, [currentUser, progress, curriculum]);

  const bridgeFirebaseAfterLegacy = (email: string, pass: string) => {
    if (!isFirebaseAuthEnabled()) return;
    void provisionFirebaseAuth(email, pass).then(async (result) => {
      if (!result.ok) {
        if (result.status && result.status !== 503) {
          console.warn('[Auth] Firebase account was not updated. Legacy login still works.', result.status, result.message);
        }
        return;
      }
      const retry = await signInWithFirebaseEmail(email, pass);
      if (retry !== 'signed-in') {
        console.warn('[Auth] Firebase account is ready. The next login will pick it up.', retry);
      }
    }).catch((error) => {
      console.warn('[Auth] Firebase provision skipped. Legacy login still works.', error);
    });
  };

  // Managers get a server-checked camera session from the password just
  // accepted. Failure here must not block the rest of login. The open app
  // renews that session, so a later visit does not ask for the password.
  const grantCameraAccess = async (user: User, email: string, password: string) => {
    if (user.role !== UserRole.MANAGER && user.role !== UserRole.ADMIN) {
      clearCameraSession();
      return;
    }
    const result = await mintCameraSession(email, password);
    if (result.ok === false && result.status !== 503) {
      console.warn('[Camera] Camera session was not saved.', result.status);
    }
  };

  const handleLoginAction = async (email: string, pass: string): Promise<User> => {
    if (isFirebaseAuthEnabled()) {
      const fb = await signInWithFirebaseEmail(email, pass);
      if (fb === 'signed-in') {
        const freshData = await performCloudSync();
        const userList = freshData?.users || allUsers;
        const found = userList.find(u => u.email.toLowerCase() === email.toLowerCase().trim());
        if (found?.active === false) {
          await signOutFirebase();
          throw new Error("Your account has been deactivated. Contact your manager.");
        }
        if (found) {
          const orgId = found.orgId || DEFAULT_ORG_ID;
          if (!currentOrg || currentOrg.id !== orgId) {
            const org = await db.fetchOrg(orgId);
            if (org) {
              db.setOrg(org.id);
              setCurrentOrg(org);
              applyOrgTheme(org);
            }
          }
          if (found.mustChangePassword) {
            await grantCameraAccess(found, email, pass);
            setForcePasswordChangeUser(found);
            return found;
          }
          await grantCameraAccess(found, email, pass);
          localStorage.setItem(SESSION_STORAGE_KEY, found.email);
          setCurrentUser(found);
          return found;
        }
        console.warn('[Auth] Firebase signed in but the staff list did not include this email. Trying the existing password check.');
      }
    }

    const freshData = await performCloudSync();
    const userList = freshData?.users || allUsers;

    console.log('[Auth] Login attempt for:', email);
    console.log('[Auth] Total users available:', userList.length);
    console.log('[Auth] User emails:', userList.map(u => u.email));

    const found = userList.find(u => u.email.toLowerCase() === email.toLowerCase().trim());
    if (!found || !found.password) {
      console.error('[Auth] User not found or no password.', { found: !!found, hasPassword: !!found?.password });
      throw new Error("Invalid credentials or account not found.");
    }

    console.log('[Auth] Found user:', found.email, '| Password is hashed:', isHashed(found.password), '| Password preview:', found.password.substring(0, 15) + '...');

    const passwordMatch = await verifyPassword(pass, found.password);
    if (!passwordMatch) {
      console.error('[Auth] Password verification failed. Stored password hashed:', isHashed(found.password));
      throw new Error("Invalid credentials or account not found.");
    }

    // Check if account has been deactivated by an admin
    if (found.active === false) {
      throw new Error("Your account has been deactivated. Contact your manager.");
    }

    // Build a single updated user object for any needed migrations
    let migratedUser = { ...found };
    let needsMigration = false;

    // Auto-migrate plaintext password to hashed on successful login
    if (!isHashed(found.password)) {
      try {
        migratedUser.password = await hashPassword(pass);
        needsMigration = true;
        console.log(`[Auth] Will migrate password hash for ${found.email}`);
      } catch (e) {
        console.warn('[Auth] Password hash failed:', e);
      }
    }

    // Ensure user has orgId set (migrate legacy users)
    if (!found.orgId) {
      migratedUser.orgId = DEFAULT_ORG_ID;
      needsMigration = true;
    }

    // Save all migrations in a single write to avoid overwriting the hash
    if (needsMigration) {
      try {
        await db.syncUser(migratedUser, { changePassword: true });
        console.log(`[Auth] Migrated user ${found.email} (hash=${!isHashed(found.password)}, orgId=${!found.orgId})`);
      } catch (e) {
        console.warn('[Auth] User migration failed:', e);
      }
    }

    // Load org config for user
    const orgId = found.orgId || DEFAULT_ORG_ID;
    if (!currentOrg || currentOrg.id !== orgId) {
      const org = await db.fetchOrg(orgId);
      if (org) {
        db.setOrg(org.id);
        setCurrentOrg(org);
        applyOrgTheme(org);
      }
    }

    // If user must change password, intercept login and show password change screen
    if (migratedUser.mustChangePassword) {
      await grantCameraAccess(migratedUser, email, pass);
      setForcePasswordChangeUser(migratedUser);
      bridgeFirebaseAfterLegacy(email, pass);
      return migratedUser;
    }

    await grantCameraAccess(migratedUser, email, pass);
    // Persist session to localStorage
    localStorage.setItem(SESSION_STORAGE_KEY, found.email);

    setCurrentUser(migratedUser);
    bridgeFirebaseAfterLegacy(email, pass);
    return migratedUser;
  };

  const handleSignupAction = async (user: User) => {
    // Hash password before saving
    const hashed = await hashPassword(user.password || '');
    const secureUser = { ...user, password: hashed };
    await db.syncUser(secureUser, { changePassword: true });
    const freshData = await performCloudSync();
    setAllUsers(freshData?.users || []);

    await grantCameraAccess(secureUser, secureUser.email, user.password || '');
    // Persist session to localStorage
    localStorage.setItem(SESSION_STORAGE_KEY, secureUser.email);

    setCurrentUser(secureUser);
    bridgeFirebaseAfterLegacy(secureUser.email, user.password || '');
  };

  const handlePasswordResetAction = async (email: string, pass: string) => {
    const freshData = await performCloudSync();
    const userList = freshData?.users || allUsers;
    const user = userList.find(u => u.email.toLowerCase() === email.toLowerCase().trim());

    if (!user) {
      throw new Error("Account not found.");
    }

    const hashed = await hashPassword(pass);
    const updated = { ...user, password: hashed };
    await db.syncUser(updated, { changePassword: true });
    await performCloudSync(true);
    bridgeFirebaseAfterLegacy(email, pass);
  };

  const handleForcePasswordChange = async (newPassword: string) => {
    if (!forcePasswordChangeUser) return;
    const hashed = await hashPassword(newPassword);
    const updated = { ...forcePasswordChangeUser, password: hashed, mustChangePassword: false };
    await db.syncUser(updated, { changePassword: true });
    await performCloudSync(true);
    bridgeFirebaseAfterLegacy(updated.email, newPassword);
    await grantCameraAccess(updated, updated.email, newPassword);

    // Complete login
    localStorage.setItem(SESSION_STORAGE_KEY, updated.email);
    setCurrentUser(updated);
    setForcePasswordChangeUser(null);
  };

  const handleOnboardingComplete = async (data: OnboardingData) => {
    // Generate orgId from shop name
    let orgId = 'org-' + data.orgName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    // Check for collision
    const existing = await db.fetchOrg(orgId);
    if (existing) {
      orgId = orgId + '-' + Date.now();
    }

    // Create organization
    const org: Organization = {
      id: orgId,
      name: data.orgName.toUpperCase(),
      primaryColor: data.branding.primaryColor,
      accentColor: data.branding.accentColor,
      logo: data.branding.logo,
      stores: data.stores,
      createdAt: new Date().toISOString(),
    };

    await db.createOrg(org);
    db.setOrg(orgId);

    // Get starter pack data and seed to Firestore
    const pack = getStarterPack(data.packId, data.stores.map(s => s.id));
    await db.seedOrgData(orgId, {
      curriculum: pack.curriculum,
      templates: pack.templates,
      recipes: pack.recipes,
      manual: pack.manual,
    });

    // Create admin user with hashed password
    const hashedPassword = await hashPassword(data.user.password);
    const adminUser: User = {
      id: `u-admin-${Date.now()}`,
      name: data.user.name,
      email: data.user.email,
      password: hashedPassword,
      role: UserRole.ADMIN,
      storeId: data.stores[0].id,
      orgId: orgId,
    };

    await db.syncUser(adminUser, { changePassword: true });

    // Set org state and auto-login
    setCurrentOrg(org);
    applyOrgTheme(org);
    setCurrentUser(adminUser);
    setCurrentStoreId(data.stores[0].id);
    setOnboardingMode(false);

    // Load the new org's data
    setCurriculum(pack.curriculum);
    setTemplates(pack.templates);
    setRecipes(pack.recipes);
    setManual(pack.manual);
    setAllUsers([adminUser]);
    setSubmissions([]);
    setProgress([]);

    console.log(`[Onboarding] Organization "${org.name}" (${orgId}) created with pack "${data.packId}"`);
  };

  const handleLessonComplete = async (lessonId: string, score?: number, fileData?: { url: string, name: string }, checklistCompleted?: string[], checklistPhotos?: Record<string, string>): Promise<boolean> => {
    if (!currentUser) return false;
    const entry: UserProgress = {
      userId: currentUser.id,
      lessonId,
      status: 'COMPLETED',
      score,
      completedAt: new Date().toISOString(),
      fileUrl: fileData?.url,
      fileName: fileData?.name,
      checklistCompleted,
      checklistPhotos
    };

    setProgress(prev => mergePendingProgress(prev, [entry]));
    pendingProgressRef.current = mergePendingProgress(pendingProgressRef.current, [entry]);
    // Retry the save up to 3 times, and NEVER fail silently — a lesson that
    // shows completed on screen but never persisted is how staff "lose"
    // training days later.
    let saved = false;
    for (let attempt = 0; attempt < 3 && !saved; attempt++) {
      try {
        if (attempt > 0) await new Promise(r => setTimeout(r, 1500 * attempt));
        await db.pushProgress([entry]);
        saved = true;
      } catch (e) {
        console.error(`[Training] Progress save attempt ${attempt + 1} failed:`, e);
      }
    }
    pendingProgressRef.current = pendingProgressRef.current.filter(p => !(p.userId === entry.userId && p.lessonId === entry.lessonId));
    if (!saved) {
      // Roll back the optimistic entry so the lesson stays open to retry.
      setProgress(prev => prev.filter(p => !(p.userId === entry.userId && p.lessonId === entry.lessonId && p.completedAt === entry.completedAt)));
      setSaveError('Your lesson completion could NOT be saved. Check your connection and redo the final step of the lesson.');
      return false;
    }
    performCloudSync(true);
    return true;
  };

  const auditPhotoWithAI = async (photoUrl: string, taskTitle: string): Promise<{ flagged: boolean; reason: string }> => {
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

      // Convert photo to base64 — handle both data URLs and HTTPS URLs
      let base64Data: string;
      if (photoUrl.startsWith('data:')) {
        base64Data = photoUrl.split(',')[1];
      } else {
        console.log(`[AI Audit] Fetching image from URL: ${photoUrl.substring(0, 80)}...`);
        const imgResponse = await fetch(photoUrl);
        const blob = await imgResponse.blob();
        const arrayBuffer = await blob.arrayBuffer();
        const bytes = new Uint8Array(arrayBuffer);
        let binary = '';
        bytes.forEach(b => binary += String.fromCharCode(b));
        base64Data = btoa(binary);
      }

      // Include manager corrections so the AI learns from past overrides
      let learnedCorrections = '';
      try {
        const feedback = await db.fetchAuditFeedback();
        if (feedback.length > 0) {
          const corrections = feedback.map(f =>
            `- Task "${f.taskTitle}": You flagged "${f.aiReason}" but the manager said: "${f.managerFeedback}"`
          ).join('\n');
          learnedCorrections = `\n\nLEARNED CORRECTIONS FROM MANAGERS (do NOT repeat these mistakes):\n${corrections}`;
        }
      } catch (e) {
        console.warn('[AI Audit] Could not load feedback:', e);
      }

      const response = await ai.models.generateContent({
        // Vision ANALYSIS model — 'gemini-2.5-flash-image' is the image
        // GENERATION model and returns unreliable results for auditing.
        model: 'gemini-2.5-flash',
        contents: {
          parts: [
            { inlineData: { mimeType: 'image/jpeg', data: base64Data } },
            { text: `You are an operations auditor for Boundaries Coffee. The task name is: "${taskTitle}". Determine if this photo actually shows proof of the task being completed correctly in a cafe setting. Return ONLY a JSON object in this format: {"flagged": boolean, "reason": "Short explanation"}. Flag it if it is irrelevant, blurry, or incorrect.${learnedCorrections}` }
          ]
        },
      });
      // Gemini often wraps JSON in ```json fences — extract the object before
      // parsing. A raw JSON.parse threw here, which silently returned
      // "not flagged" for every photo the model DID flag.
      const text = response.text || '';
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) {
        console.warn('[AI Audit] No JSON in model response:', text.substring(0, 120));
        return { flagged: false, reason: 'Audit returned no verdict' };
      }
      const verdict = JSON.parse(jsonMatch[0]);
      return { flagged: verdict.flagged === true, reason: typeof verdict.reason === 'string' ? verdict.reason : '' };
    } catch (e) {
      console.error("AI Audit Error:", e);
      return { flagged: false, reason: "Audit service unavailable" };
    }
  };

  const handleChecklistUpdate = async (data: { id?: string, templateId: string, responses: any, isFinal: boolean, targetDate: string }): Promise<boolean> => {
    // Protect against the heartbeat before AND after the write. Persist first;
    // photo re-upload + Gemini audit are a follow-up write so a long AI pass
    // cannot expire the 7s window and restore a pre-submit cloud snapshot.
    lastSubmissionUpdateRef.current = Date.now();

    const templateForSave = templates.find(t => t.id === data.templateId);
    const taskResults = keepTaskResultsForTemplate(
      Object.entries(data.responses).map(([taskId, res]: any) => ({
        taskId,
        completed: res.completed,
        photoUrl: res.photo, // Keep for backwards compatibility
        photoUrls: res.photos || (res.photo ? [res.photo] : undefined), // New array format
        value: res.value,
        comment: res.comment,
        completedByUserId: res.completedByUserId || currentUser?.id || 'unknown',
        completedAt: res.completedAt || new Date().toISOString(),
        aiFlagged: res.aiFlagged,
        aiReason: res.aiReason
      })),
      templateForSave,
      templates,
    );

    // Log photo task info for debugging
    const photoTasks = taskResults.filter(r => r.photoUrls && r.photoUrls.length > 0);
    if (photoTasks.length > 0) {
      const totalPhotos = photoTasks.reduce((sum, r) => sum + (r.photoUrls?.length || 0), 0);
      const totalPhotoSize = photoTasks.reduce((sum, r) => sum + (r.photoUrls?.reduce((s: number, p: string) => s + (p?.length || 0), 0) || 0), 0);
      console.log(`[Checklist] ${photoTasks.length} task(s) with ${totalPhotos} total photo(s), size: ${Math.round(totalPhotoSize / 1024)}KB`);
    }

    // Never let one checklist's form write into (or finalize) another checklist's row.
    const { existing, idMismatch } = findExistingSubmissionForSave<ChecklistSubmission>(submissions, data, currentStoreId);
    if (idMismatch) {
      console.warn(`[Checklist] Ignored submission id ${data.id}: it does not belong to ${data.templateId} on ${data.targetDate}`);
    }

    // Capture Toast metrics snapshot when finalizing for leader performance scoring
    const toastSnapshotData = data.isFinal && toastSales ? {
      averageTurnTime: toastSales.averageTurnTime,
      averageCheck: toastSales.averageCheck,
      totalSales: toastSales.totalSales,
      totalOrders: toastSales.totalOrders,
      snapshotAt: new Date().toISOString(),
    } : undefined;

    const submission: ChecklistSubmission = existing ? {
      ...existing,
      taskResults,
      status: data.isFinal ? 'PENDING' : 'DRAFT' as any,
      submittedAt: data.isFinal ? new Date().toISOString() : existing.submittedAt,
      toastSnapshot: toastSnapshotData || existing.toastSnapshot,
    } : {
      id: (!idMismatch && data.id) || `sub-${Date.now()}`,
      userId: currentUser?.id || 'anonymous',
      storeId: currentStoreId,
      templateId: data.templateId,
      date: data.targetDate,
      status: data.isFinal ? 'PENDING' : 'DRAFT',
      submittedAt: data.isFinal ? new Date().toISOString() : undefined,
      taskResults,
      toastSnapshot: toastSnapshotData,
    };

    setSubmissions(prev => {
      const filtered = prev.filter(s => s.id !== submission.id);
      return [submission, ...filtered];
    });

    let success = false;
    try {
      success = await db.pushSubmission(submission);
    } catch (err) {
      console.error('[App] Failed to save submission:', submission.id, err);
      success = false;
    }
    lastSubmissionUpdateRef.current = Date.now();

    if (!success) {
      setSaveError('Failed to save logbook entry. Please check your connection and try again.');
      console.error('[App] Failed to save submission:', submission.id);
      // Don't trigger sync after failed save — it would overwrite the local
      // optimistic update once the 7-second protection window expires.
      return false;
    }

    setSaveError(null);

    if (data.isFinal) {
      void (async () => {
        lastSubmissionUpdateRef.current = Date.now();
        try {
          // Re-upload any photos still stored as inline base64 (their original
          // upload to Firebase Storage failed). Inline photos bloat the
          // submissions doc and get stripped by size-limit pruning later — which
          // made AI-flagged photos vanish from the manager's audit queue.
          let audited = await Promise.all(submission.taskResults.map(async (res) => {
            const photos = res.photoUrls || [];
            if (!photos.some(p => p?.startsWith('data:image/'))) return res;
            const uploaded = await Promise.all(photos.map(async (p, idx) => {
              if (!p?.startsWith('data:image/')) return p;
              try {
                const path = `photos/${currentStoreId}/${data.targetDate}/${submission.id}/${res.taskId}-${idx}-retry.jpg`;
                const url = await db.uploadPhoto(p, path);
                console.log(`[Checklist] Recovered base64 photo to Storage: ${res.taskId}-${idx}`);
                return url;
              } catch (e) {
                console.warn(`[Checklist] Photo re-upload failed for ${res.taskId}-${idx}, keeping inline:`, e);
                return p; // keep base64 as last resort
              }
            }));
            return { ...res, photoUrls: uploaded, photoUrl: uploaded[0] || res.photoUrl };
          }));

          const template = templates.find(t => t.id === data.templateId);
          audited = await Promise.all(audited.map(async (res) => {
            const photos = res.photoUrls || (res.photoUrl ? [res.photoUrl] : []);
            if (photos.length > 0 && !res.aiFlagged) {
              const task = template?.tasks.find(t => t.id === res.taskId);
              for (const url of photos) {
                if (!url) continue;
                console.log(`[AI Audit] Auditing photo for task: ${task?.title}`);
                const audit = await auditPhotoWithAI(url, task?.title || 'Unknown Task');
                console.log(`[AI Audit] Result: flagged=${audit.flagged}, reason="${audit.reason}"`);
                if (audit.flagged) {
                  return { ...res, aiFlagged: true, aiReason: audit.reason };
                }
              }
              return { ...res, aiFlagged: false, aiReason: '' };
            }
            return res;
          }));

          const updated = { ...submission, taskResults: audited };
          setSubmissions(prev => prev.map(s => s.id === updated.id ? { ...s, taskResults: audited } : s));
          lastSubmissionUpdateRef.current = Date.now();
          await db.pushSubmission(updated);
          lastSubmissionUpdateRef.current = Date.now();
        } catch (err) {
          console.error('[App] Follow-up photo audit failed (work already saved):', err);
        } finally {
          lastSubmissionUpdateRef.current = Date.now();
          performCloudSync(true);
        }
      })();
    } else {
      performCloudSync(true);
    }

    return true;
  };

  const handleReview = async (id: string, approved: boolean) => {
    const sub = submissions.find(s => s.id === id);
    if (sub) {
      const updated = { ...sub, status: approved ? 'APPROVED' : 'REJECTED' as any };
      setSubmissions(prev => prev.map(s => s.id === id ? updated : s));
      const success = await db.pushSubmission(updated);
      if (!success) {
        setSaveError('Failed to save review. Please check your connection and try again.');
      } else {
        setSaveError(null);
      }
      performCloudSync(true);
    }
  };

  const handleOverrideAIFlag = async (submissionId: string, taskId: string, approve: boolean, feedback?: string) => {
    if (!currentUser) return;
    const sub = submissions.find(s => s.id === submissionId);
    if (!sub) return;

    const flaggedResult = sub.taskResults.find(tr => tr.taskId === taskId);
    const updatedTaskResults = sub.taskResults.map(tr => {
      if (tr.taskId === taskId) {
        if (approve) {
          return {
            ...tr,
            aiFlagged: false,
            managerOverride: true,
            overrideBy: currentUser.id,
            overrideAt: new Date().toISOString()
          };
        }
        return tr;
      }
      return tr;
    });

    const updated = { ...sub, taskResults: updatedTaskResults };
    setSubmissions(prev => prev.map(s => s.id === submissionId ? updated : s));
    const success = await db.pushSubmission(updated);
    if (!success) {
      setSaveError('Failed to save override. Please check your connection and try again.');
    } else {
      setSaveError(null);
      // Save feedback so AI learns from this correction
      if (approve && feedback?.trim() && flaggedResult) {
        const tpl = templates.find(t => t.id === sub.templateId);
        const taskTitle = tpl?.tasks?.find(t => t.id === taskId)?.title || 'Unknown Task';
        await db.pushAuditFeedback({
          id: `fb-${Date.now()}`,
          taskTitle,
          aiReason: flaggedResult.aiReason || 'Unknown',
          managerFeedback: feedback.trim(),
          createdAt: new Date().toISOString(),
          createdBy: currentUser.id,
        });
        console.log(`[AI Feedback] Saved manager correction for "${taskTitle}"`);
      }
    }
    performCloudSync(true);
  };

  const handleResetSubmission = async (id: string) => {
    // Mark interaction to prevent sync overwrites
    lastSubmissionUpdateRef.current = Date.now();
    
    // Wipe locally
    const nextSubmissions = submissions.filter(s => s.id !== id);
    setSubmissions(nextSubmissions);
    
    // Delete on cloud by id from a fresh guarded read — never push the
    // local list (an empty/stale local list wiped all stores' logbooks).
    const ok = await db.deleteSubmission(id);
    if (!ok) setSaveError('Could not reset that log right now. Please refresh and try again.');
    performCloudSync(true);
  };

  const handleUpdateTemplate = async (tpl: ChecklistTemplate) => {
    // Optimistic UI update
    const updated = templates.map(t => t.id === tpl.id ? tpl : t);
    setTemplates(updated);
    // Use fetch-merge-save to prevent overwriting other users' changes
    await db.updateTemplate(tpl);
    performCloudSync(true);
  };

  const handleUpdateRecipes = async (nextRecipes: Recipe[]) => {
    setRecipes(nextRecipes);
    await db.pushRecipes(nextRecipes);
    performCloudSync(true);
  };

  const handleUpdateSingleRecipe = async (recipe: Recipe) => {
    // Optimistic UI update
    const updated = recipes.map(r => r.id === recipe.id ? recipe : r);
    setRecipes(updated);
    // Use fetch-merge-save to prevent overwriting other users' changes
    await db.updateRecipe(recipe);
    performCloudSync(true);
  };

  const handleUpdateUserHomeStore = async (storeId: string) => {
    if (!currentUser) return;
    const updatedUser = { ...currentUser, storeId };
    setCurrentUser(updatedUser);
    setCurrentStoreId(storeId);
    await db.syncUser(updatedUser);
    performCloudSync(true);
  };

  // Derive stores from org, fallback to MOCK_STORES
  const orgStores = useMemo(() => {
    return currentOrg?.stores && currentOrg.stores.length > 0 ? currentOrg.stores : MOCK_STORES;
  }, [currentOrg]);

  // Handler for saving org config (used by ManagerHub branding/stores)
  const handleSaveOrg = useCallback(async (updatedOrg: Organization) => {
    const success = await db.saveOrg(updatedOrg);
    if (success) {
      setCurrentOrg(updatedOrg);
      applyOrgTheme(updatedOrg);
      console.log('[App] Organization config saved');
    }
    return success;
  }, []);

  // Sync Toast employees as app users. Toast is the source of truth for who
  // is active (except Daniel). Failed / empty pulls are a no-op.
  const handleSyncToastEmployees = useCallback(async (toastEmployees: ToastSyncEmployee[]) => {
    console.log('[App] Syncing Toast employees as users...', toastEmployees.length);

    const decision = decideToastRosterSync(allUsers, toastEmployees);
    if (decision.kind === 'skip-empty') {
      console.log('[App] Toast roster sync skipped: empty, error, or junk-only list');
      return 0;
    }

    let changeCount = 0;

    for (const { user, guid } of decision.link) {
      const shouldReactivate = decision.reactivate.some(u => u.id === user.id);
      await db.syncUser({
        ...user,
        toastEmployeeGuid: guid,
        // Now on Toast — the pre-start hold is no longer needed.
        toastHoldUntil: undefined,
        ...(shouldReactivate ? { active: true } : {}),
      });
      changeCount++;
      console.log(`[App] Linked existing user ${user.email} to Toast guid ${guid}`);
    }

    for (const user of decision.reactivate) {
      if (decision.link.some(l => l.user.id === user.id)) continue;
      await db.syncUser({ ...user, active: true });
      changeCount++;
      console.log(`[App] Reactivated ${user.email} from Toast`);
    }

    for (const { emp, email } of decision.create) {
      const hashedTempPw = await hashPassword('temp123');
      const newUser = buildToastSyncedUser(emp, email, hashedTempPw, currentOrg?.id);
      // Use syncUser (read-modify-write) to avoid overwriting other users' data
      await db.syncUser(newUser, { changePassword: true });
      changeCount++;
      console.log(`[App] Created user account for ${emp.name} (${email})`);
    }

    for (const user of decision.deactivate) {
      await db.syncUser({ ...user, active: false });
      changeCount++;
      console.log(`[App] Deactivated ${user.email} — not on current Toast roster`);
    }

    if (changeCount > 0) {
      await performCloudSync(true);
      console.log(`[App] Toast roster sync applied ${changeCount} change(s)`);
      return changeCount;
    }

    console.log('[App] Toast roster already in sync');
    return 0;
  }, [allUsers, currentOrg?.id, performCloudSync]);

  bindCameraSessionUser(
    currentUser && (currentUser.role === UserRole.MANAGER || currentUser.role === UserRole.ADMIN)
      ? currentUser.email
      : null,
  );

  if (isInitialLoading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center text-white p-12 text-center" style={{ backgroundColor: 'var(--primary, #0F2B3C)' }}>
        <div className="bg-white p-6 rounded-[2.5rem] mb-8 animate-bounce shadow-2xl">
          <div className="w-12 h-12 border-4 border-t-transparent rounded-full animate-spin" style={{ borderColor: 'var(--primary, #0F2B3C)', borderTopColor: 'transparent' }} />
        </div>
        <h2 className="text-3xl font-black uppercase tracking-tighter mb-2">Connecting to Store Cloud</h2>
        <p className="text-blue-300 font-bold uppercase tracking-widest text-[10px]">Authorizing Team Context...</p>
      </div>
    );
  }

  if (forcePasswordChangeUser) {
    return (
      <ForcePasswordChange
        userName={forcePasswordChangeUser.name}
        onSubmit={handleForcePasswordChange}
        primaryColor={currentOrg?.primaryColor || '#0F2B3C'}
      />
    );
  }

  if (!currentUser || !effectiveUser) {
    if (onboardingMode) {
      return (
        <Onboarding
          onComplete={handleOnboardingComplete}
          onBack={() => setOnboardingMode(false)}
        />
      );
    }

    return (
      <Login 
        onLogin={handleLoginAction}
        onSignup={handleSignupAction}
        onPasswordReset={handlePasswordResetAction}
        users={allUsers} 
        stores={orgStores}
        version={APP_VERSION}
        org={currentOrg}
        onStartOnboarding={() => setOnboardingMode(true)}
      />
    );
  }

  const storeTemplates = templates.filter(t => t.storeId === currentStoreId);
  const storeSubmissions = submissions.filter(s => s.storeId === currentStoreId);
  const storeUsers = storeRosterUsers(allUsers, currentStoreId);
  const storeProgress = progress.filter(p => storeUsers.some(u => u.id === p.userId));
  const isManager = currentUser.role === UserRole.MANAGER || currentUser.role === UserRole.ADMIN;
  const activeStores = orgStores;

  return (
    <Layout
      user={effectiveUser}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onLogout={() => {
        localStorage.removeItem(SESSION_STORAGE_KEY);
        clearCameraSession();
        void signOutFirebase();
        setCurrentUser(null);
      }}
      stores={activeStores}
      currentStoreId={currentStoreId}
      onStoreChange={setCurrentStoreId}
      onUserStoreChange={handleUpdateUserHomeStore}
      isSyncing={isSyncing}
      manual={manual}
      recipes={recipes}
      version={APP_VERSION}
      toastSales={toastSales}
      toastClockedIn={toastClockedIn}
      salesComparison={salesComparison}
      org={currentOrg}
    >
      {pendingUploads > 0 && (
        <div className="bg-amber-500 text-white px-4 py-3 text-sm font-bold">
          {pendingUploads} photo{pendingUploads === 1 ? '' : 's'} waiting to upload. They stay on this device and retry automatically.
        </div>
      )}
      {saveError && (
        <div className="bg-red-500 text-white px-4 py-3 text-sm font-bold flex items-center justify-between">
          <span>{saveError}</span>
          <button onClick={() => setSaveError(null)} className="text-white/80 hover:text-white">
            Dismiss
          </button>
        </div>
      )}
      <div className="animate-in fade-in duration-500">
        {activeTab === 'training' && (
          <TrainingView
            curriculum={curriculum}
            progress={progress.filter(p => p.userId === currentUser.id)}
            onCompleteLesson={handleLessonComplete}
            canEdit={currentUser.email.toLowerCase().endsWith('@boundariescoffee.com')}
            onUpdateCurriculum={async (next) => {
              setCurriculum(next);
              await db.pushCurriculum(next);
              performCloudSync(true);
            }}
            onResetLessonProgress={async (lessonId) => {
              console.log(`[App] Resetting progress for lesson ${lessonId} for user ${currentUser.id}`);
              await db.deleteProgress(currentUser.id, lessonId);
              const updatedProgress = progress.filter(p => !(p.userId === currentUser.id && p.lessonId === lessonId));
              setProgress(updatedProgress);
              performCloudSync(true);
              console.log(`[App] Progress reset complete - lesson should now show interactive elements`);
            }}
            teamProgress={storeProgress}
            users={storeUsers}
          />
        )}
        {activeTab === 'recipes' && (
          <RecipeBook
            manual={manual}
            recipes={recipes}
            isManager={isManager}
            onUpdateRecipes={handleUpdateRecipes}
          />
        )}
        {activeTab === 'inventory' && (
          <InventoryView
            currentUser={currentUser}
            stores={activeStores}
            currentStoreId={currentStoreId}
            inventoryItems={inventoryItems}
            inventoryCounts={inventoryCounts}
            onSubmitCount={async (count) => {
              setInventoryCounts(prev => {
                const idx = prev.findIndex(c => c.id === count.id);
                return idx > -1 ? prev.map((c, i) => i === idx ? count : c) : [count, ...prev];
              });
              await db.pushInventoryCount(count);
            }}
            onUpdateItems={async (items) => {
              setInventoryItems(items);
              await db.pushInventoryItems(currentStoreId, items);
            }}
          />
        )}
        {activeTab === 'dashboard' && (
          <StaffDashboard
            currentUser={currentUser}
            allUsers={allUsers}
            submissions={storeSubmissions}
            templates={storeTemplates}
            progress={progress.filter(p => p.userId === currentUser.id)}
            curriculum={curriculum}
            toastSales={toastSales}
            toastClockedIn={toastClockedIn}
          />
        )}
        {activeTab === 'ops' && (
          <OpsView 
            user={currentUser}
            storeId={currentStoreId}
            allUsers={allUsers} 
            templates={storeTemplates} 
            existingSubmissions={storeSubmissions} 
            onUpdate={handleChecklistUpdate} 
            onResetSubmission={handleResetSubmission}
            inventoryItems={inventoryItems}
            inventoryCountDates={inventoryCounts.filter(count => count.storeId === currentStoreId).map(count => count.date)}
          />
        )}
        {activeTab === 'manager' && (
          <ManagerHub
            staff={storeUsers}
            allUsers={allUsers}
            currentUser={currentUser}
            submissions={storeSubmissions}
            templates={storeTemplates}
            curriculum={curriculum}
            allProgress={storeProgress}
            manual={manual}
            recipes={recipes}
            onReview={handleReview}
            onOverrideAIFlag={handleOverrideAIFlag}
            onResetSubmission={handleResetSubmission}
            org={currentOrg}
            onSaveOrg={handleSaveOrg}
            onPhotoComment={async (submissionId, taskId, comment) => {
              const submission = submissions.find(s => s.id === submissionId);
              if (!submission) return;

              const updatedResults = submission.taskResults.map(tr =>
                tr.taskId === taskId
                  ? {
                      ...tr,
                      managerPhotoComment: comment,
                      managerPhotoCommentBy: currentUser.id,
                      managerPhotoCommentAt: new Date().toISOString()
                    }
                  : tr
              );

              const updatedSubmission = {
                ...submission,
                taskResults: updatedResults
              };

              const allUpdated = submissions.map(s =>
                s.id === submissionId ? updatedSubmission : s
              );

              setSubmissions(allUpdated);
              await db.pushSubmission(updatedSubmission);
              performCloudSync(true);
            }}
            onUpdateTemplate={handleUpdateTemplate}
            onAddTemplate={async (tpl) => {
              const newTemplate = { ...tpl, storeId: currentStoreId };
              // Optimistic UI update
              setTemplates(prev => [...prev, newTemplate]);
              // Use fetch-merge-save to prevent overwriting other users' changes
              await db.updateTemplate(newTemplate);
              performCloudSync(true);
            }}
            onDeleteTemplate={async (id) => {
              // Optimistic UI update
              setTemplates(prev => prev.filter(t => t.id !== id));
              // Use fetch-merge-save to prevent overwriting other users' changes
              await db.deleteTemplate(id);
              performCloudSync(true);
            }}
            onUpdateManual={async (next) => {
              setManual(next);
              await db.pushManual(next);
              performCloudSync(true);
            }}
            onUpdateRecipes={handleUpdateRecipes}
            currentStoreId={currentStoreId}
            stores={activeStores}
            onUserUpdated={() => performCloudSync(true)}
            onToastSalesUpdate={setToastSales}
            onToastClockedInUpdate={setToastClockedIn}
            onSalesComparisonUpdate={setSalesComparison}
            onSyncToastEmployees={handleSyncToastEmployees}
          />
        )}
      </div>
    </Layout>
  );
};

export default App;