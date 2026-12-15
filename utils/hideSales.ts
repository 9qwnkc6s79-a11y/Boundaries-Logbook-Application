/**
 * Display-only sales masking. Never used to rewrite stored or fetched numbers.
 *
 * On when:
 * - the URL has ?demo=1 (forced, ignores the saved preference)
 * - this device saved "hide" in localStorage
 * - there is no saved preference and the build is a Vercel Preview (VERCEL_ENV=preview)
 *
 * Off by default on production and local builds.
 */

export const HIDE_SALES_STORAGE_KEY = 'brewshift.hideSales';

export const MASKED_DOLLARS = '$•••';
export const MASKED_THOUSANDS = '•••k';
export const MASKED_PERCENT = '•••%';

export type SalesAmountFormat = 'locale' | 'whole' | 'cents' | 'k' | 'currency';

/** Build-time VERCEL_ENV, exposed to the client by vite.config.ts. */
export function readVercelEnv(): string {
  const value = import.meta.env.VITE_VERCEL_ENV;
  return typeof value === 'string' ? value : '';
}

export function isPreviewDeployment(vercelEnv: string | undefined): boolean {
  return vercelEnv === 'preview';
}

export function demoQueryForcesHide(search: string): boolean {
  const query = search.startsWith('?') ? search.slice(1) : search;
  return new URLSearchParams(query).get('demo') === '1';
}

export function resolveHideSales(options: {
  search: string;
  stored: string | null;
  vercelEnv?: string;
}): boolean {
  if (demoQueryForcesHide(options.search)) return true;
  if (options.stored === '1') return true;
  if (options.stored === '0') return false;
  return isPreviewDeployment(options.vercelEnv);
}

export function formatSalesAmount(
  value: number | null | undefined,
  hidden: boolean,
  format: SalesAmountFormat,
  fallback = '—'
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  if (hidden) return format === 'k' ? MASKED_THOUSANDS : MASKED_DOLLARS;
  if (format === 'k') return `${Math.round(value / 1000)}k`;
  if (format === 'whole') return `$${value.toFixed(0)}`;
  if (format === 'cents') return `$${value.toFixed(2)}`;
  if (format === 'currency') return value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
  return `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Labor percent is sales-derived (labor $ / sales). Mask the ratio, not the wage dollars. */
export function formatLaborPercent(value: number | null | undefined, hidden: boolean, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  if (hidden) return MASKED_PERCENT;
  return `${value.toFixed(1)}%`;
}

/** Signed cash variance. Hidden values stay masked; the underlying number is not changed. */
export function formatSignedCash(value: number | null | undefined, hidden: boolean, fallback = '—'): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return fallback;
  if (hidden) return MASKED_DOLLARS;
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}`;
}
