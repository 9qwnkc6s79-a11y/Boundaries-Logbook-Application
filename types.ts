
export enum UserRole {
  TRAINEE = 'TRAINEE',
  TRAINER = 'TRAINER',
  MANAGER = 'MANAGER',
  ADMIN = 'ADMIN'
}

export interface User {
  id: string;
  name: string;
  email: string;
  password?: string;
  role: UserRole;
  storeId: string;
  active?: boolean;
  toastEmployeeGuid?: string;
  orgId?: string;
  mustChangePassword?: boolean;
  trainerId?: string;  // user id of the trainer responsible for overseeing this person's training
  /**
   * YYYY-MM-DD. Pre-start hire who is not in Toast yet: the Toast roster sync
   * keeps this account active through this date. Expires on its own, so a
   * stale manual account still comes off once the date passes.
   */
  toastHoldUntil?: string;
  /** Offboarded: stays inactive; Toast roster sync must not reactivate. */
  offboarded?: boolean;
  offboardedAt?: string;
}

// Employee data returned from Toast sync endpoint (api/toast-employees)
export interface ToastSyncEmployee {
  guid: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  jobTitle: string;
  location: string;   // 'littleelm' or 'prosper'
  storeId: string;     // 'store-elm' or 'store-prosper'
  externalId: string;
  deleted: boolean;
}

export interface Store {
  id: string;
  name: string;
}

export interface Organization {
  id: string;
  name: string;
  logo?: string;           // URL to logo image
  primaryColor: string;    // hex, default '#001F3F'
  accentColor: string;     // hex, default '#DC2626'
  stores: Store[];
  toastConfig?: {
    clientId?: string;
    clientSecret?: string;
    managementGroupGuid?: string;
    locations: Record<string, string[]>;  // location key → restaurant GUIDs
  };
  createdAt: string;
  plan?: string;           // 'starter' | 'pro' | 'scale'
  /**
   * Legacy pasted camera URLs. The drive-thru tile does not read this.
   * Cameras come from GET /api/camera?mode=list, with utils/cameraTiles.ts as the fallback.
   */
  cameras?: CameraFeedConfig[];
}

/** Legacy shape kept so older org documents still type-check. Not used by the drive-thru tile. */
export interface CameraFeedConfig {
  storeId: string;
  name?: string;
  url: string;
}

export interface ManualSection {
  id: string;
  number: number;
  title: string;
  content: string;
  isPlaceholder?: boolean;
}

export interface ChecklistItem {
  id: string;
  title: string;
  description?: string;
  requiresPhoto?: boolean;
  examplePhotoUrl?: string; // Reference photo showing what the result should look like
}

export interface Lesson {
  id: string;
  moduleId: string;
  title: string;
  type: 'CONTENT' | 'VIDEO' | 'PRACTICE' | 'QUIZ' | 'SIGN_OFF' | 'FILE_UPLOAD';
  content?: string;
  videoUrl?: string;
  durationMinutes?: number;
  quizQuestions?: QuizQuestion[];
  signOffRequired?: boolean;
  fileLabel?: string;
  checklistItems?: ChecklistItem[]; // For PRACTICE lessons with checkable items
  requiredWatchPercentage?: number; // Minimum % of video required to watch (default 80)
}

export interface QuizQuestion {
  id: string;
  type: 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'SELECT_ALL';
  question: string;
  options?: string[];
  correctAnswers: string[];
  explanation?: string; // Why this answer is correct / what trainees should know
}

export interface TrainingModule {
  id: string;
  title: string;
  description: string;
  category: 'ONBOARDING' | 'CONTINUED' | 'BARISTA_SKILLS';
  lessons: Lesson[];
}

export interface PracticeSubmission {
  id: string;
  lessonId: string;
  userId: string;
  submittedAt: string;
  checklistCompleted: string[];
  checklistPhotos: Record<string, string>;
  managerFeedback?: string; // Optional feedback from manager
  managerRating?: number; // 1-5 star rating
}

export interface VideoProgress {
  lessonId: string;
  userId: string;
  watchedSeconds: number;
  totalSeconds: number;
  lastWatchedAt: string;
  completed: boolean;
}

export interface UserProgress {
  userId: string;
  lessonId: string;
  status: 'LOCKED' | 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  score?: number;
  signedOffBy?: string;
  completedAt?: string;
  fileUrl?: string;
  fileName?: string;
  checklistCompleted?: string[]; // IDs of completed checklist items (latest submission)
  checklistPhotos?: Record<string, string>; // Photos for checklist items (latest submission)
  practiceSubmissions?: PracticeSubmission[]; // History of all practice attempts
  videoProgress?: VideoProgress; // Video watch tracking
  attemptCount?: number; // Number of times lesson was attempted
  lastAttemptDate?: string; // Date of most recent attempt
}

export interface ChecklistTask {
  id: string;
  title: string;
  requiresPhoto: boolean;
  requiredPhotos?: number; // Number of photos required (1 if requiresPhoto is true and this is not set)
  requiresValue?: string;
  isCritical?: boolean;
}

export interface ChecklistTemplate {
  id: string;
  name: string;
  storeId: string;
  type: 'OPENING' | 'SHIFT_CHANGE' | 'CLOSING' | 'WEEKLY' | 'MONTHLY';
  deadlineHour: number; // 24h format (e.g., 7 for 7am, 21 for 9pm)
  unlockHour: number; // 24h format - when the checklist rolls over to the current calendar day
  tasks: ChecklistTask[];
}

export interface ChecklistSubmission {
  id: string;
  userId: string; 
  storeId: string;
  templateId: string;
  date: string; // ISO string for the specific "target date" this checklist covers
  status: 'DRAFT' | 'PENDING' | 'APPROVED' | 'REJECTED';
  submittedAt?: string; // Actual time the user pressed "Finalize"
  taskResults: {
    taskId: string;
    completed: boolean;
    photoUrl?: string;
    photoUrls?: string[]; // Support for multiple photos
    value?: string;
    comment?: string;
    completedByUserId: string;
    completedAt: string;
    aiFlagged?: boolean;
    aiReason?: string;
    managerOverride?: boolean; // Manager approved despite AI flag
    overrideBy?: string; // Manager user ID who approved
    overrideAt?: string; // Timestamp of override
    managerPhotoComment?: string; // Manager's feedback/notes on photo
    managerPhotoCommentBy?: string; // Manager user ID who commented
    managerPhotoCommentAt?: string; // Timestamp of comment
  }[];
  managerNotes?: string;
  toastSnapshot?: {
    averageTurnTime?: number;
    averageCheck?: number;
    totalSales?: number;
    totalOrders?: number;
    snapshotAt: string;
  };
}

export interface AuditFeedback {
  id: string;
  taskTitle: string;
  aiReason: string;
  managerFeedback: string;
  createdAt: string;
  createdBy: string;
}

export interface Recipe {
  id: string;
  title: string;
  category: string; // e.g. "Espresso", "Lemonades", "Seasonal"
  type: 'ESPRESSO' | 'GRID' | 'BATCH' | 'STANDARD';

  // Espresso Stats
  dose?: string;
  yield?: string;
  time?: string;

  // Grid Data (for sizing charts)
  gridColumns?: string[];
  gridRows?: { label: string; values: string[] }[];

  // Batch / Standard Data
  ingredients?: { name: string; quantity: string }[];
  steps?: string[];

  notes?: string;
  lastUpdated?: string;
}

// Toast POS Integration Types
export interface ToastEmployee {
  guid: string;
  entityId: string;
  firstName: string;
  lastName: string;
  email?: string;
  externalEmployeeId?: string;
  chosenName?: string;
  deleted: boolean;
}

export interface ToastTimeEntry {
  employeeGuid: string;
  employeeName: string;
  jobName: string;
  inDate: string; // ISO timestamp
  outDate?: string; // ISO timestamp (undefined if still clocked in)
  regularHours: number;
  overtimeHours: number;
  totalHours: number;
  deleted: boolean;
}

export interface ToastLaborEntry {
  employeeGuid: string;
  employeeName: string;
  jobName: string;
  totalHours: number;
  regularHours: number;
  overtimeHours: number;
  shifts: number;
}

export interface ToastSalesData {
  startDate: string;
  endDate: string;
  totalSales: number;
  totalOrders: number;
  averageCheck: number;
  totalTips: number;
  averageTurnTime: number; // in minutes
  paymentMethods: Record<string, number>;
  hourlySales: Record<number, number>;
  lastUpdated: string;
}

/** Manager Hub labor vs sales tile. Port of dashboard /api/manager/budget @ 274056b. */
export type LaborCostStatus = 'ok' | 'blocked' | 'incomplete' | 'unavailable';
export type LaborVsTarget = 'under' | 'over' | 'unavailable';
export type MissingWageField = 'hourlyWage' | 'hours' | 'both';

/** Punch that made a store Incomplete. API never includes a wage amount. */
export interface MissingWagePunch {
  store: string;
  employeeName: string | null;
  employeeGuid: string;
  nameUnknown: boolean;
  jobName: string;
  jobGuid: string;
  inDate: string | null;
  outDate: string | null;
  inDateChicago: string | null;
  outDateChicago: string | null;
  hours: number | null;
  missing: MissingWageField;
}

export interface ManagerStoreBudget {
  name: string;
  todaySales: number | null;
  mtdSales: number | null;
  mtdNetSales: number | null;
  mtdDiscounts: number | null;
  mtdLaborDollars: number | null;
  mtdLaborPercent: number | null;
  laborStatus: LaborCostStatus;
  laborVsTarget: LaborVsTarget;
  laborMessage: string;
  missingWagePunches?: MissingWagePunch[];
  /** Non-hourly punches (null hourlyWage). Excluded from labor $, not Incomplete. */
  punchesExcluded?: number;
}

export interface ManagerBudget {
  timezone: 'America/Chicago';
  businessDate: string;
  period: { startDate: string; endDate: string; daysRequested: number; daysSucceeded: number };
  salesBasis: 'gross';
  salesComplete: boolean;
  salesNote?: string;
  laborTargetPercent: number;
  littleElm: ManagerStoreBudget;
  prosper: ManagerStoreBudget;
  labor: {
    status: LaborCostStatus;
    source: 'era.labor.totalCost' | 'timeEntries.hourlyWage' | null;
    message: string;
    missingWagePunches?: MissingWagePunch[];
  };
}

// Toast Cash Management Types
export interface ToastCashData {
  location: string;
  startDate: string;
  endDate: string;
  cashIn: number; // Cash added to drawer
  cashOut: number; // Cash removed to safe (safe drops)
  payOuts: number; // Cash paid out for goods/services
  tipOuts: number; // Cash paid out for tips
  netCashRemoved: number; // Total cash removed (cashOut + payOuts + tipOuts)
  entries: {
    type: string;
    amount: number;
    createdDate: string;
    reason?: string;
    employeeName: string;
  }[];
  lastUpdated: string;
}

// Cash Deposit Tracking (Bank Deposits)
export interface CashDeposit {
  id: string;
  storeId: string;
  depositDate: string; // ISO date string when deposit was made to bank
  depositedBy: string; // User ID of manager who made deposit
  depositedByName: string; // Name for display
  depositedAt: string; // ISO timestamp when deposit was recorded in app

  // Calculation period
  periodStart: string; // Start date for this deposit period
  periodEnd: string; // End date for this deposit period

  // Expected cash calculation
  expectedDeposit: number; // Expected cash from sales minus safe drops
  actualDeposit: number; // Actual cash deposited at bank
  variance: number; // Difference (actualDeposit - expectedDeposit)
  variancePercent: number; // Variance as percentage of expected

  // Status based on variance
  status: 'PASS' | 'REVIEW' | 'FAIL';

  // Breakdown
  totalCashSales: number; // Total cash sales in period
  totalCashRemoved: number; // Total cash drops + pay-outs in period

  notes?: string; // Optional notes about the deposit
}

// Team Leader Performance Tracking
export interface ShiftOwnership {
  id: string;
  storeId: string;
  date: string; // ISO date (YYYY-MM-DD)
  shiftType: 'OPENING' | 'SHIFT_CHANGE' | 'CLOSING';

  // Leadership
  leaders: {
    userId: string;
    name: string;
    jobTitle: string;
    priority: number; // 1 = GM, 2 = Team Leader
    employeeGuid: string; // Toast employee GUID
  }[];
  multipleLeadersOnDuty: boolean; // True if 2+ leaders (both penalized)
  noLeaderOnDuty: boolean; // True if no leader clocked in

  // Team members (non-leaders)
  teamMembers: {
    userId: string;
    name: string;
    jobTitle: string;
  }[];

  // Checklist accountability
  checklistSubmittedBy?: string; // User ID who submitted
  checklistSubmittedAt?: string; // Timestamp
  checklistDueAt: string; // When it was due
  checklistOnTime: boolean;
  submissionDelayMinutes: number; // Negative if early, positive if late

  // Performance data (from Toast)
  averageTurnTime?: number; // Minutes
  totalSales?: number;
  totalOrders?: number;

  // Calculated scores
  timelinessScore: number; // 0-40
  turnTimeScore: number; // 0-40
  salesScore: number; // 0-20
  totalScore: number; // 0-100
}

export interface TeamLeaderPerformance {
  userId: string;
  name: string;
  storeId: string;
  period: {
    startDate: string;
    endDate: string;
  };

  // Shift statistics
  totalShiftsLed: number;
  shiftsWithMultipleLeaders: number; // How many times shared responsibility

  // Timeliness
  onTimeSubmissions: number;
  lateSubmissions: number;
  averageDelayMinutes: number;
  timelinessScore: number; // Average across all shifts

  // Turn time
  averageTurnTime: number; // Across all shifts they led
  bestTurnTime: number;
  worstTurnTime: number;
  turnTimeScore: number;

  // Sales
  averageSalesPerShift: number;
  totalSalesGenerated: number;
  salesScore: number;

  // Overall
  overallScore: number; // 0-100
  rank: number; // 1 = best, compared to other leaders
  trend: 'UP' | 'DOWN' | 'STABLE'; // Compared to last period
}

// Order Attribution - tracks which shift leader each order belongs to
export interface AttributedOrder {
  id: string; // Toast order GUID
  storeId: string;

  // Order details from Toast
  orderNumber: string;
  openedAt: string; // ISO timestamp when order was opened
  closedAt: string; // ISO timestamp when order was closed

  // Metrics
  netAmount: number; // Net sales amount (pre-tax)
  turnTimeMinutes: number; // Time from open to close in minutes
  guestCount: number;

  // Attribution
  shiftLeaderId: string; // User ID of the team leader when order was opened
  shiftLeaderName: string;
  shiftLeaderToastGuid?: string; // Toast employee GUID for verification

  // Metadata
  attributedAt: string; // When this attribution was recorded
  checkGuid?: string; // Toast check GUID for reference
}

// Aggregated metrics for a shift leader
export interface ShiftLeaderMetrics {
  userId: string;
  name: string;
  storeId: string;
  periodStart: string;
  periodEnd: string;

  // Order metrics
  totalOrders: number;
  totalNetSales: number;
  avgTicket: number;
  avgTurnTime: number;
  totalGuests: number;

  // Timeliness (from checklist submissions)
  checklistsSubmitted: number;
  onTimeSubmissions: number;
  lateSubmissions: number;
  avgDelayMinutes: number;

  // Scores
  turnTimeScore: number; // 0-40
  avgTicketScore: number; // 0-25
  timelinessScore: number; // 0-40
  reviewBonus: number; // From 5-star reviews
  totalScore: number;
}

// Google Reviews Integration

export interface GoogleReview {
  authorName: string;
  rating: number;
  text: string;
  publishTime: string;
  profilePhotoUrl?: string;
}

export interface TrackedGoogleReview {
  id: string;
  storeId: string;
  location: string;
  authorName: string;
  rating: number;
  text: string;
  publishTime: string;
  detectedAt: string;
  attributedToUserId: string | null;
  attributedToName: string | null;
  bonusAwarded: boolean;
  bonusPoints: number;
  // Employee mention tracking (+20 pts per mention)
  mentionedEmployeeIds?: string[];
  mentionedEmployeeNames?: string[];
  mentionBonusPoints?: number;
}

export interface GoogleReviewsData {
  trackedReviews: TrackedGoogleReview[];
  lastPolled: Record<string, string>;
}

// Inventory Management
export interface InventoryItem {
  id: string;
  name: string;
  brand?: string;
  category: string;
  storageLocation: string;
  /** Where it sits: Walk-in/fridge, Dry storage, Back stock, Bar/front, Cleaning. The Saturday count is grouped by product category, not by this location. */
  locationGroup?: string;
  /** Syrups only. Mainline prints before seasonal/occasional inside the Syrups category. */
  syrupLine?: 'mainline' | 'seasonal';
  vendor: string;
  par: number;
  /** On hand at or under this flags a reorder. Fall / dormant rows store 0. */
  reorderPoint?: number;
  /** Raw par-sheet status (Active, FALL, DORMANT, OVERSTOCK, Carried par, …). */
  catalogStatus?: string;
  /** Order-to-par rounds to this many count units. Missing means 1. */
  packSize?: number;
  /** Optional dollars per count unit. Waste $ uses it when set. Admins edit it. */
  unitCost?: number;
  unit?: string;
  active: boolean;
  sortOrder?: number;
}

// ── Warehouse Inventory (admin) ──
// Bulk items are received at the warehouse, then transferred to stores.
// The TRANSFER is the expense event — it hits that store's COGS.
export interface WarehouseItem {
  id: string;
  name: string;          // e.g. "12oz Hot Cups"
  unit: string;          // e.g. "case", "sleeve"
  quantity: number;      // on hand at the warehouse
  costPerUnit: number;   // current cost per unit (used for transfers)
  active: boolean;
  createdAt: string;
}

export interface WarehouseTransaction {
  id: string;
  itemId: string;
  itemName: string;      // denormalized so reports survive item renames
  unit: string;
  type: 'RECEIVE' | 'TRANSFER' | 'ADJUST';
  quantity: number;      // always positive; type determines direction
  costPerUnit: number;   // unit cost at transaction time
  totalCost: number;     // quantity * costPerUnit — COGS value for TRANSFERs
  storeId?: string;      // TRANSFER destination
  storeName?: string;
  date: string;          // ISO timestamp
  byUserId: string;
  byUserName: string;
  notes?: string;
}

export interface InventoryCount {
  id: string;
  storeId: string;
  date: string;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  counts: Record<string, number>;
}

// ── Toast food 86 / last-sold / closing waste ──
// Toast Bakery + taco QUANTITY + OUT_OF_STOCK + IN_STOCK-with-qty SKUs
// (not drinks, milk modifiers, retail, unnamed stock GUIDs, or other non-food modifiers).

export type FoodCategoryHint = 'food' | 'drink' | 'unknown';
export type Food86Source = 'webhook' | 'poll';

export interface FoodSkuStatus {
  itemGuid: string;
  multiLocationId?: string;
  name: string;
  menuName?: string;
  menuGroup?: string;
  status: 'QUANTITY' | 'OUT_OF_STOCK' | 'UNKNOWN' | string;
  quantity: number | null; // null = Toast has no stock row; never invent a count
  categoryHint: FoodCategoryHint;
  includeInFoodView: boolean;
}

export interface FoodSkuDay extends FoodSkuStatus {
  lastSoldAt: string | null;
  soldCount: number;
  soldOutAt: string | null;
}

export interface Food86Event {
  storeId: string;
  location: string;
  businessDate: string; // America/Chicago YYYY-MM-DD
  itemGuid: string;
  itemName?: string;
  soldOutAt: string; // ISO
  source: Food86Source;
}

export interface FoodClosingWasteEntry {
  storeId: string;
  businessDate: string;
  itemGuid: string;
  itemName?: string;
  leftoverQty: number | null;
  wasteQty: number | null;
  updatedAt: string;
  updatedBy: string;
  updatedByName?: string;
}

export interface FoodSoldResponse {
  ok: boolean;
  location: string;
  storeId: string;
  businessDate: string;
  stockScopeOk: boolean;
  code?: string;
  error?: string;
  hint?: string;
  status?: number;
  items: FoodSkuDay[];
  excludedDrinkCount: number;
  excludedNonBakeryCount?: number;
  persisted86Count?: number;
}

// Archived monthly leaderboard results
export interface ArchivedLeaderboard {
  id: string; // Format: "YYYY-MM" (e.g., "2025-01")
  storeId: string;
  month: number; // 1-12
  year: number;
  archivedAt: string; // ISO timestamp when archived

  // Winner details
  winnerId: string;
  winnerName: string;
  winnerScore: number;

  // Full rankings
  rankings: {
    userId: string;
    name: string;
    rank: number;
    effectiveScore: number;
    totalShifts: number;
    orderCount: number;
    avgTurnTimeMinutes?: number;
    avgTicketDollars?: number;
    onTimeRate: number;
    fiveStarReviewCount: number;
  }[];
}

// Monthly two-way performance reviews (manager↔employee). Not practice
// managerFeedback and not aiAuditFeedback.
export type ReviewDirection = 'DOWN' | 'UP';
export type ReviewStatus = 'DRAFT' | 'SUBMITTED';

export interface PerformanceReview {
  id: string;
  reviewerId: string;
  reviewerName: string;
  subjectId: string;
  subjectName: string;
  storeId: string;
  period: string; // YYYY-MM in America/Chicago
  direction: ReviewDirection;
  status: ReviewStatus;
  overall: number; // 1-5
  keepDoing?: string;
  startDoing?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
}

// ── SOP Team Member Performance Review (Boundaries_Team_Performance_Review.docx)
// Separate from monthly two-way PerformanceReview. Do not reuse that document.
// Working cadence is MONTHLY; QUARTERLY / ANNUAL are checkpoint period keys on the same form.

export type SopReviewType = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'PIP';
export type SopSubjectRole = 'TEAM_MEMBER' | 'TEAM_LEADER';
export type SopDisciplinaryStatus = 'NO_CONCERNS' | 'ACTIVE_STRIKE' | 'TARDY_NO_SHOW' | 'PIP_REQUIRED';

export interface SopActionRow {
  id: string;
  area: string;
  action: string;
  targetDate: string;
}

export interface SopGoalRow {
  id: string;
  goal: string;
  measure: string;
  targetDate: string;
}

export interface TeamPerformanceReview {
  id: string;
  subjectId: string;
  subjectName: string;
  subjectRole: SopSubjectRole;
  storeId: string;
  reviewerId: string;
  reviewerName: string;
  reviewedByName: string;
  reviewDate: string; // YYYY-MM-DD America/Chicago
  period: string;
  reviewType: SopReviewType;
  strikesOnFile: number;
  ratings: Record<string, number>; // item id → 1–5 (omit blank); MONTHLY uses section ids
  sectionComments: Record<string, string>;
  overallRating: number; // 1–5; 0 until manager confirms
  weightedScore?: number;
  keyThemes?: string;
  developmentPlan: SopActionRow[];
  goals: SopGoalRow[];
  disciplinaryStatus: SopDisciplinaryStatus;
  strikeNumber?: number;
  strikeDate?: string;
  tardyDate?: string;
  pipDate?: string;
  managerPrintName?: string;
  managerSignedDate?: string;
  teamMemberPrintName?: string;
  teamMemberSignedDate?: string;
  status: ReviewStatus;
  createdAt: string;
  updatedAt: string;
  submittedAt?: string;
}
