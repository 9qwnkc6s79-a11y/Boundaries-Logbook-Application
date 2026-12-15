import React, { useEffect, useState } from 'react';
import { Car, RefreshCw } from 'lucide-react';
import type { User } from '../types';
import { fetchWithCameraAuth, mintCameraSession } from '../services/cameraClient';
import {
  matchNoteLabel,
  type DriveThruReport,
  type DriveThruRow,
  type UnmatchedCheckRow,
} from '../utils/driveThruMatch';
import { driveThruStoreById } from '../utils/driveThruStores';
import { chicagoIsoDate, formatChicagoTime, formatGapSeconds, formatSeconds } from '../utils/driveThruTime';
import { formatSalesAmount } from '../utils/hideSales';
import { useHideSales } from '../utils/hideSalesContext';

interface DriveThruCarsProps {
  storeId: string;
  user: User;
  /** Labeled sample. Skips the API. */
  fixtureReport?: DriveThruReport;
}

function useSalesMoney() {
  const { hidden } = useHideSales();
  return (value: number | null | undefined) => formatSalesAmount(value, hidden, 'cents', '—');
}

function isReport(body: unknown): body is DriveThruReport {
  if (!body || typeof body !== 'object') return false;
  const row = body as Partial<DriveThruReport>;
  return row.ok === true && Array.isArray(row.cars) && !!row.summary && typeof row.date === 'string';
}

function statusClass(status: DriveThruRow['matchStatus']): string {
  if (status === 'matched') return 'bg-green-50 text-green-700 border-green-200';
  if (status === 'matched_weak') return 'bg-amber-50 text-amber-700 border-amber-200';
  if (status === 'non_customer') return 'bg-neutral-100 text-neutral-600 border-neutral-200';
  return 'bg-red-50 text-red-700 border-red-200';
}

function MatchNote({ note }: { note: string | null }) {
  const label = matchNoteLabel(note);
  if (!label) return null;
  return <p className="text-[10px] font-medium text-neutral-400 mt-1">{label}</p>;
}

function TripTiming({ row }: { row: DriveThruRow }) {
  return (
    <div className="text-[11px] leading-4 text-neutral-600">
      <div>First contact → leave {formatSeconds(row.fcToLeaveS)}</div>
      <div>At window {formatSeconds(row.arriveToLeaveS)}</div>
      <div>Trip {formatSeconds(row.totalTripS)}</div>
    </div>
  );
}

function CarCards({ rows }: { rows: DriveThruRow[] }) {
  const money = useSalesMoney();
  return (
    <div className="md:hidden space-y-3">
      {rows.map(row => (
        <article key={row.visitId} className="rounded-xl border border-neutral-100 p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-black text-[#0F2B3C]">v{row.visitId}</div>
              <div className="text-[12px] font-bold text-neutral-700">{formatChicagoTime(row.firstContactAt)} · {row.greetKind || '—'}</div>
              <MatchNote note={row.matchNotes} />
            </div>
            <span className={`inline-block px-2 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wide ${statusClass(row.matchStatus)}`}>
              {row.matchLabel}
            </span>
          </div>
          <div className="text-[12px] text-neutral-700">
            <span className="font-black text-[#0F2B3C]">{row.checkNumber ? `#${row.checkNumber}` : '—'}</span>
            {' · '}{money(row.checkTotal)}
            {row.itemCount !== null ? ` · ${row.itemCount} item${row.itemCount === 1 ? '' : 's'}` : ''}
            {row.gapS !== null ? ` · gap ${formatGapSeconds(row.gapS)}` : ''}
          </div>
          {row.items && <p className="text-[11px] text-neutral-500">{row.items}</p>}
          <TripTiming row={row} />
          {row.reviewNote && <p className="text-[10px] text-neutral-400">{row.reviewNote}</p>}
        </article>
      ))}
    </div>
  );
}

function CarTable({ rows }: { rows: DriveThruRow[] }) {
  const money = useSalesMoney();
  if (rows.length === 0) {
    return <p className="text-sm font-bold text-neutral-400">No customer cars in this day.</p>;
  }
  return (
    <>
      <CarCards rows={rows} />
      <div className="hidden md:block overflow-x-auto">
      <table className="w-full min-w-[860px] text-left border-collapse">
        <thead>
          <tr className="text-[9px] font-black uppercase tracking-widest text-neutral-400">
            <th className="py-2 pr-3">Car</th>
            <th className="py-2 pr-3">Times</th>
            <th className="py-2 pr-3">Greet</th>
            <th className="py-2 pr-3">Check</th>
            <th className="py-2 pr-3">Total</th>
            <th className="py-2 pr-3">Items</th>
            <th className="py-2 pr-3">Gap</th>
            <th className="py-2 pr-3">Match</th>
            <th className="py-2">Trip</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => (
            <tr key={row.visitId} className="border-t border-neutral-100 align-top">
              <td className="py-3 pr-3">
                <div className="text-sm font-black text-[#0F2B3C]">v{row.visitId}</div>
                <MatchNote note={row.matchNotes} />
              </td>
              <td className="py-3 pr-3 text-[12px] text-neutral-700 whitespace-nowrap">
                <div className="font-bold">{formatChicagoTime(row.firstContactAt)}</div>
                <div className="text-[10px] text-neutral-400">
                  Window {formatChicagoTime(row.windowArriveAt)}–{formatChicagoTime(row.windowLeaveAt)}
                </div>
                <div className="text-[10px] text-neutral-400">Out {formatChicagoTime(row.exitAt)}</div>
              </td>
              <td className="py-3 pr-3 text-[12px] font-bold capitalize text-neutral-700">{row.greetKind || '—'}</td>
              <td className="py-3 pr-3 text-[12px] text-neutral-700 whitespace-nowrap">
                <div className="font-black text-[#0F2B3C]">{row.checkNumber ? `#${row.checkNumber}` : '—'}</div>
                {row.checkCreatedAt && <div className="text-[10px] text-neutral-400">{formatChicagoTime(row.checkCreatedAt)}</div>}
              </td>
              <td className="py-3 pr-3 text-[12px] font-bold text-neutral-800">{money(row.checkTotal)}</td>
              <td className="py-3 pr-3 text-[12px] text-neutral-700 max-w-[220px]">
                {row.itemCount === null ? '—' : <span className="font-bold">{row.itemCount}</span>}
                {row.items ? <div className="text-[10px] text-neutral-500">{row.items}</div> : null}
              </td>
              <td className="py-3 pr-3 text-[12px] font-bold text-neutral-800 whitespace-nowrap">{formatGapSeconds(row.gapS)}</td>
              <td className="py-3 pr-3">
                <span className={`inline-block px-2 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wide ${statusClass(row.matchStatus)}`}>
                  {row.matchLabel}
                </span>
                {row.reviewNote && <p className="text-[10px] text-neutral-400 mt-1 max-w-[200px]">{row.reviewNote}</p>}
              </td>
              <td className="py-3"><TripTiming row={row} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

function UnmatchedChecks({ rows }: { rows: UnmatchedCheckRow[] }) {
  const money = useSalesMoney();
  if (rows.length === 0) return null;
  return (
    <div>
      <h3 className="text-[11px] font-black uppercase tracking-widest text-[#0F2B3C] mb-2">Lane checks with no camera car</h3>
      <div className="md:hidden space-y-2">
        {rows.map(row => (
          <article key={`${row.checkNumber}-${row.createdAt}`} className="rounded-xl border border-neutral-100 p-3">
            <div className="text-sm font-black text-[#0F2B3C]">#{row.checkNumber || '—'} · {money(row.total)}</div>
            <div className="text-[12px] text-neutral-600">{formatChicagoTime(row.createdAt)} · {row.itemCount} · {row.items}</div>
            <p className="text-[11px] text-neutral-500 mt-1">{row.reviewNote || 'No camera car within 150 seconds.'}</p>
          </article>
        ))}
      </div>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="text-[9px] font-black uppercase tracking-widest text-neutral-400">
              <th className="py-2 pr-3">Check</th>
              <th className="py-2 pr-3">Created</th>
              <th className="py-2 pr-3">Total</th>
              <th className="py-2 pr-3">Items</th>
              <th className="py-2">Review</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={`${row.checkNumber}-${row.createdAt}`} className="border-t border-neutral-100 align-top">
                <td className="py-2 pr-3 text-sm font-black text-[#0F2B3C]">#{row.checkNumber || '—'}</td>
                <td className="py-2 pr-3 text-[12px] font-bold text-neutral-700">{formatChicagoTime(row.createdAt)}</td>
                <td className="py-2 pr-3 text-[12px] font-bold">{money(row.total)}</td>
                <td className="py-2 pr-3 text-[12px] text-neutral-600">{row.itemCount} · {row.items}</td>
                <td className="py-2 text-[11px] text-neutral-500">{row.reviewNote || 'No camera car within 150 seconds.'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const DriveThruCars: React.FC<DriveThruCarsProps> = ({ storeId, user, fixtureReport }) => {
  const money = useSalesMoney();
  const store = driveThruStoreById(storeId);
  const today = chicagoIsoDate(new Date());
  const [date, setDate] = useState(fixtureReport?.date || today);
  const [report, setReport] = useState<DriveThruReport | null>(fixtureReport || null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'auth'>(fixtureReport ? 'ready' : 'loading');
  const [detail, setDetail] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (fixtureReport) {
      setReport(fixtureReport);
      setPhase('ready');
      setDetail(null);
      return;
    }
    if (!store) return;
    const controller = new AbortController();
    let cancelled = false;
    const load = async () => {
      setPhase('loading');
      setDetail(null);
      const params = new URLSearchParams({ date, storeId: store.storeId });
      if (reload > 0) params.set('refresh', '1');
      const result = await fetchWithCameraAuth(`/api/drive-thru-cars?${params.toString()}`, controller.signal);
      if (cancelled) return;
      if (!(result instanceof Response)) {
        if (result.status === 401) {
          setPhase('auth');
          setDetail('Enter your password to load drive-thru cars.');
          return;
        }
        setPhase('error');
        setDetail(result.error || 'Drive-thru report failed');
        return;
      }
      const body = await result.json().catch(() => null);
      if (result.status === 401) {
        setPhase('auth');
        setDetail('Enter your password to load drive-thru cars.');
        return;
      }
      if (result.status === 403) {
        setPhase('error');
        setDetail("You don't have access to drive-thru cars.");
        return;
      }
      if (!result.ok || !isReport(body)) {
        const message = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
          ? (body as { error: string }).error
          : 'Drive-thru report failed';
        setPhase('error');
        setDetail(message);
        return;
      }
      setReport(body);
      setPhase('ready');
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [date, fixtureReport, reload, store]);

  if (!store && !fixtureReport) return null;

  const sampleOffDate = !!fixtureReport && date !== fixtureReport.date;
  const summary = report?.summary;

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!user.email || unlocking) return;
    setUnlocking(true);
    const minted = await mintCameraSession(user.email, password);
    setUnlocking(false);
    if (!minted.ok) {
      setDetail(minted.status === 403 ? "You don't have access to drive-thru cars." : 'Password didn’t match.');
      return;
    }
    setPassword('');
    setReload(value => value + 1);
  };

  return (
    <section className="bg-white p-4 md:p-6 rounded-xl border border-neutral-100 shadow-sm" aria-label="Drive-thru cars">
      <div className="flex flex-col md:flex-row md:items-end gap-3 mb-4">
        <div className="flex items-center gap-3 flex-1">
          <div className="p-2 bg-blue-50 text-blue-600 rounded-xl"><Car size={20} /></div>
          <div>
            <h2 className="text-lg md:text-xl font-black text-[#0F2B3C] uppercase tracking-tight">Drive-Thru Cars</h2>
            <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest">
              {store?.label || 'Little Elm'} · America/Chicago · ticket and items per car
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-[9px] font-black uppercase tracking-widest text-neutral-400" htmlFor="drive-thru-date">Date</label>
          <input
            id="drive-thru-date"
            type="date"
            max={today}
            value={date}
            onChange={event => setDate(event.target.value)}
            className="border border-neutral-200 rounded-lg px-2 py-1.5 text-sm font-bold text-[#0F2B3C]"
          />
          {!fixtureReport && (
            <button
              type="button"
              onClick={() => setReload(value => value + 1)}
              className="text-[9px] font-bold uppercase tracking-wide text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
            >
              <RefreshCw size={12} /> Refresh
            </button>
          )}
        </div>
      </div>

      {fixtureReport && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-bold text-amber-800">
          {fixtureReport.sampleLabel || 'Sample data. Not live store data.'}
        </p>
      )}

      {phase === 'loading' && <p className="text-sm font-bold text-neutral-400">Matching cars to checks…</p>}

      {phase === 'auth' && (
        <form onSubmit={unlock} className="max-w-sm space-y-2">
          <p className="text-sm font-bold text-[#0F2B3C]">{detail}</p>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={event => setPassword(event.target.value)}
            className="w-full p-3 rounded-lg border border-neutral-200 text-sm"
            aria-label="Password"
          />
          <button
            type="submit"
            disabled={unlocking || password.length === 0}
            className="px-4 py-2 rounded-lg bg-[#0F2B3C] text-white text-[10px] font-black uppercase tracking-widest disabled:opacity-50"
          >
            {unlocking ? 'Checking…' : 'Load cars'}
          </button>
        </form>
      )}

      {phase === 'error' && (
        <div className="space-y-2">
          <p className="text-sm font-bold text-red-600">{detail || 'Drive-thru report failed'}</p>
          <button
            type="button"
            onClick={() => setReload(value => value + 1)}
            className="text-[10px] font-black uppercase tracking-widest text-blue-600"
          >
            Retry
          </button>
        </div>
      )}

      {phase === 'ready' && sampleOffDate && (
        <p className="text-sm font-bold text-neutral-500">This sample is only for {fixtureReport?.date}. Live dates load in Manager Hub.</p>
      )}

      {phase === 'ready' && report && summary && !sampleOffDate && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <Stat label="Cars" value={String(summary.cars)} />
            <Stat label="Matched" value={summary.matchedPct === null ? '—' : `${summary.matchedPct}%`} detail={`${summary.matched} of ${summary.cars}`} />
            <Stat label="Confident" value={summary.confidentPct === null ? '—' : `${summary.confidentPct}%`} detail={`${summary.confident} within 60s`} />
            <Stat label="Avg ticket" value={money(summary.avgTicket)} detail="Matched cars" />
            <Stat label="To window leave" value={formatSeconds(summary.medianFcToLeaveS)} detail="Median, first contact" />
            <Stat label="Unmatched checks" value={String(summary.unmatchedChecks)} detail={`${summary.eligibleChecks} lane checks`} />
          </div>

          <div className="md:hidden space-y-2">
            {summary.groups.map(group => (
              <div key={group.id} className="flex items-center justify-between gap-3 border-t border-neutral-100 py-2">
                <div>
                  <div className="text-[12px] font-bold text-[#0F2B3C]">{group.label}</div>
                  <div className="text-[10px] text-neutral-400">{group.n} car{group.n === 1 ? '' : 's'}</div>
                </div>
                <div className="text-right text-[12px]">
                  <div>{formatSeconds(group.medianFcToLeaveS)} to leave</div>
                  <div className="text-[10px] text-neutral-400">{formatSeconds(group.medianArriveToLeaveS)} at window</div>
                </div>
              </div>
            ))}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="text-[9px] font-black uppercase tracking-widest text-neutral-400">
                  <th className="py-2 pr-3">Group</th>
                  <th className="py-2 pr-3">Cars</th>
                  <th className="py-2 pr-3">Median first contact → leave</th>
                  <th className="py-2">Median at window</th>
                </tr>
              </thead>
              <tbody>
                {summary.groups.map(group => (
                  <tr key={group.id} className="border-t border-neutral-100">
                    <td className="py-2 pr-3 text-[12px] font-bold text-[#0F2B3C]">{group.label}</td>
                    <td className="py-2 pr-3 text-[12px]">{group.n}</td>
                    <td className="py-2 pr-3 text-[12px]">{formatSeconds(group.medianFcToLeaveS)}</td>
                    <td className="py-2 text-[12px]">{formatSeconds(group.medianArriveToLeaveS)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {summary.smallSample && (
            <p className="text-[12px] font-medium text-neutral-500">
              Small sample. These medians can move a lot from one car. Use them to spot slow items, not as a final revenue number.
            </p>
          )}

          <p className="text-[10px] font-medium text-neutral-400">
            Gap is check created minus first contact. Confident is 60 seconds or less. Nothing matches past 150 seconds. Times are America/Chicago.
          </p>

          <CarTable rows={report.cars} />

          <div>
            <h3 className="text-[11px] font-black uppercase tracking-widest text-[#0F2B3C] mb-1">Non-customer vehicles</h3>
            <p className="text-[12px] text-neutral-500 mb-2">
              Left out of matching. A check opened while one of these was at the window still goes to a customer car.
            </p>
            {report.nonCustomer.length === 0 ? (
              <p className="text-sm font-bold text-neutral-400">None this day.</p>
            ) : (
              <>
              <div className="md:hidden space-y-2">
                {report.nonCustomer.map(row => (
                  <article key={row.visitId} className="rounded-xl border border-neutral-100 p-3">
                    <div className="text-sm font-black text-[#0F2B3C]">v{row.visitId}</div>
                    <div className="text-[12px] text-neutral-600">{formatChicagoTime(row.firstContactAt)} · window {formatChicagoTime(row.windowArriveAt)}–{formatChicagoTime(row.windowLeaveAt)}</div>
                    <div className="text-[12px] text-neutral-700 mt-1">{row.vehicleNote || 'Non-customer'}</div>
                    <div className="text-[11px] text-neutral-500">{matchNoteLabel(row.matchNotes) || 'No camera note'}</div>
                  </article>
                ))}
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full min-w-[640px] text-left">
                  <thead>
                    <tr className="text-[9px] font-black uppercase tracking-widest text-neutral-400">
                      <th className="py-2 pr-3">Car</th>
                      <th className="py-2 pr-3">First contact</th>
                      <th className="py-2 pr-3">Window</th>
                      <th className="py-2 pr-3">Note</th>
                      <th className="py-2">Camera note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.nonCustomer.map(row => (
                      <tr key={row.visitId} className="border-t border-neutral-100">
                        <td className="py-2 pr-3 text-sm font-black text-[#0F2B3C]">v{row.visitId}</td>
                        <td className="py-2 pr-3 text-[12px]">{formatChicagoTime(row.firstContactAt)}</td>
                        <td className="py-2 pr-3 text-[12px] whitespace-nowrap">{formatChicagoTime(row.windowArriveAt)}–{formatChicagoTime(row.windowLeaveAt)}</td>
                        <td className="py-2 pr-3 text-[12px] text-neutral-600">{row.vehicleNote || 'Non-customer'}</td>
                        <td className="py-2 text-[12px] text-neutral-500">{matchNoteLabel(row.matchNotes) || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>

          <UnmatchedChecks rows={report.unmatchedChecks} />
        </div>
      )}
    </section>
  );
};

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-xl border border-neutral-100 bg-neutral-50/40 p-3">
      <div className="text-xl font-black text-[#0F2B3C]">{value}</div>
      <div className="text-[9px] font-black text-neutral-400 uppercase tracking-widest">{label}</div>
      {detail && <div className="text-[10px] font-medium text-neutral-400 mt-1">{detail}</div>}
    </div>
  );
}

export default DriveThruCars;
