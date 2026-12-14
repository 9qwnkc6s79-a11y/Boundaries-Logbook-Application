/**
 * Labeled sample shaped like the Dec 14 2026 Little Elm run.
 * The company van is not given a check. #54 stays with v48.
 * #56 sits near v48 but outside the 150s cap, so it stays unmatched.
 */

import { matchDriveThru, type CameraVisit, type DriveThruReport, type LaneCheck } from './driveThruMatch';

function visit(partial: CameraVisit): CameraVisit {
  return partial;
}

const visits: CameraVisit[] = [
  visit({
    visitId: 46,
    enteredAt: '2026-12-14T16:18:40.000Z',
    firstContactAt: '2026-12-14T16:20:00.000Z',
    greetKind: 'window',
    windowArriveAt: '2026-12-14T16:20:10.000Z',
    windowLeaveAt: '2026-12-14T16:21:51.000Z',
    exitAt: '2026-12-14T16:21:58.000Z',
    totalTripS: 198,
    waitToGreetS: 80,
    matchConfidence: 'high',
    vehicleNote: null,
    matchNotes: null,
  }),
  visit({
    visitId: 47,
    enteredAt: '2026-12-14T16:32:40.000Z',
    firstContactAt: '2026-12-14T16:33:19.000Z',
    greetKind: 'window',
    windowArriveAt: '2026-12-14T16:33:30.000Z',
    windowLeaveAt: '2026-12-14T16:36:15.000Z',
    exitAt: '2026-12-14T16:36:40.000Z',
    totalTripS: 240,
    waitToGreetS: 39,
    matchConfidence: 'high',
    vehicleNote: 'company_van: white',
    matchNotes: 'recording_review',
  }),
  visit({
    visitId: 48,
    enteredAt: '2026-12-14T16:35:20.000Z',
    firstContactAt: '2026-12-14T16:36:11.600Z',
    greetKind: 'window',
    windowArriveAt: '2026-12-14T16:36:12.000Z',
    windowLeaveAt: '2026-12-14T16:42:33.000Z',
    exitAt: '2026-12-14T16:42:40.000Z',
    totalTripS: 440,
    waitToGreetS: 51.6,
    matchConfidence: 'high',
    vehicleNote: null,
    matchNotes: 'exit_estimated_from_window_leave',
  }),
  visit({
    visitId: 49,
    enteredAt: '2026-12-14T16:48:10.000Z',
    firstContactAt: '2026-12-14T16:50:00.000Z',
    greetKind: 'walkup',
    windowArriveAt: '2026-12-14T16:52:00.000Z',
    windowLeaveAt: '2026-12-14T16:54:00.000Z',
    exitAt: '2026-12-14T16:54:20.000Z',
    totalTripS: 370,
    waitToGreetS: 110,
    matchConfidence: 'low',
    vehicleNote: null,
    matchNotes: null,
  }),
  visit({
    visitId: 60,
    enteredAt: '2026-12-14T16:58:30.000Z',
    firstContactAt: '2026-12-14T17:00:00.000Z',
    greetKind: 'window',
    windowArriveAt: '2026-12-14T17:00:05.000Z',
    windowLeaveAt: '2026-12-14T17:02:00.000Z',
    exitAt: '2026-12-14T17:02:12.000Z',
    totalTripS: 222,
    waitToGreetS: 90,
    matchConfidence: 'high',
    vehicleNote: null,
    matchNotes: null,
  }),
];

const checks: LaneCheck[] = [
  {
    id: 'c53',
    checkNumber: '53',
    createdAt: '2026-12-14T16:20:51.900Z',
    total: 4.85,
    itemCount: 1,
    items: '1x Drip Coffee',
    hasFood: false,
  },
  {
    id: 'c54',
    checkNumber: '54',
    createdAt: '2026-12-14T16:35:45.000Z',
    total: 11.2,
    itemCount: 4,
    items: '4x Add Value',
    hasFood: false,
  },
  {
    id: 'c56',
    checkNumber: '56',
    createdAt: '2026-12-14T16:39:27.000Z',
    total: 9.62,
    itemCount: 5,
    items: '4x Add Value, 1x Drip Coffee',
    hasFood: false,
  },
  {
    id: 'c57',
    checkNumber: '57',
    createdAt: '2026-12-14T16:49:01.100Z',
    total: 14.5,
    itemCount: 2,
    items: '1x Latte, 1x Kolache',
    hasFood: true,
  },
  {
    id: 'c60',
    checkNumber: '60',
    createdAt: '2026-12-14T17:01:02.700Z',
    total: 8.75,
    itemCount: 2,
    items: '1x Cappuccino, 1x Muffin',
    hasFood: true,
  },
];

export const DRIVE_THRU_FIXTURE_LABEL = 'Sample from the Dec 14, 2026 matcher run. Not live store data.';

export function driveThruFixtureReport(): DriveThruReport {
  return matchDriveThru({
    storeId: 'store-elm',
    storeLabel: 'Little Elm',
    date: '2026-12-14',
    source: 'sample',
    sampleLabel: DRIVE_THRU_FIXTURE_LABEL,
    visits,
    checks,
  });
}
