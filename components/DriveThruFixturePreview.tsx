/**
 * Labeled sample of Drive-Thru Cars for local dev and Vercel preview.
 * `/?driveThruFixture=1` on those hosts. Not linked from the app.
 */
import React, { useMemo } from 'react';
import { UserRole, type User } from '../types';
import DriveThruCars from './DriveThruCars';
import { driveThruFixtureReport } from '../utils/driveThruFixture';

const user: User = {
  id: 'preview',
  name: 'Preview',
  email: 'preview@boundariescoffee.com',
  role: UserRole.MANAGER,
  storeId: 'store-elm',
};

export function DriveThruFixturePreview() {
  const report = useMemo(() => driveThruFixtureReport(), []);
  return (
    <div className="min-h-screen bg-neutral-100 p-4 md:p-8">
      <div className="max-w-6xl mx-auto">
        <DriveThruCars storeId="store-elm" user={user} fixtureReport={report} />
      </div>
    </div>
  );
}
