/**
 * Drive-thru reporting stores. Little Elm is the only one with a visit feed.
 * Add a row here when another store gets cameras. The Toast restaurant GUID
 * stays on the server (see api/drive-thru-cars.ts).
 */

export interface DriveThruStore {
  storeId: string;
  label: string;
  toastLocation: 'littleelm';
}

export const DRIVE_THRU_STORES: readonly DriveThruStore[] = [
  { storeId: 'store-elm', label: 'Little Elm', toastLocation: 'littleelm' },
];

export function driveThruStoreById(storeId: string | null | undefined): DriveThruStore | null {
  const clean = (storeId || '').trim();
  return DRIVE_THRU_STORES.find(store => store.storeId === clean) || null;
}

const PRODUCTION_HOSTS = new Set(['boundaries-logbook-application.vercel.app']);

/** Labeled sample page for local dev and Vercel preview URLs. Production stays on the live view. */
export function driveThruFixturePreviewAllowed(hostname: string): boolean {
  const host = (hostname || '').trim().toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return true;
  if (PRODUCTION_HOSTS.has(host)) return false;
  return host.endsWith('.vercel.app');
}
