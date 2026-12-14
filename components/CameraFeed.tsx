import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Video } from 'lucide-react';
import { User, UserRole } from '../types';
import { camerasToShow, roleCanViewCamera, type CameraTile } from '../utils/cameraTiles';
import { LIVE_RECONNECT_MIN_MS, LIVE_WINDOW_MS, nextSnapshotDelay } from '../utils/cameraTiming';
import {
  cameraErrorMessage,
  consumeCameraStream,
  fetchCameraList,
  fetchCameraSnapshot,
  mintCameraSession,
  type CameraCallError,
} from '../services/cameraClient';

interface CameraSectionProps {
  currentStoreId: string;
  currentUser?: User | null;
}

function tabHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function sleep(ms: number, isCancelled: () => boolean): Promise<void> {
  return new Promise(resolve => {
    const timer = window.setTimeout(resolve, ms);
    const poll = window.setInterval(() => {
      if (isCancelled()) {
        window.clearTimeout(timer);
        window.clearInterval(poll);
        resolve();
      }
    }, 200);
    window.setTimeout(() => window.clearInterval(poll), ms + 50);
  });
}

function waitUntilVisible(isCancelled: () => boolean): Promise<void> {
  if (!tabHidden() || isCancelled()) {
    return Promise.resolve();
  }
  return new Promise(resolve => {
    const onChange = () => {
      if (isCancelled() || document.visibilityState === 'visible') {
        document.removeEventListener('visibilitychange', onChange);
        resolve();
      }
    };
    document.addEventListener('visibilitychange', onChange);
  });
}

function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const CameraTileView: React.FC<{
  camera: CameraTile;
  user: User;
  retryToken: number;
}> = ({ camera, user, retryToken }) => {
  const [mode, setMode] = useState<'snapshot' | 'live'>('snapshot');
  const [src, setSrc] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'offline' | 'auth'>('loading');
  const [detail, setDetail] = useState<string | null>(null);
  const [liveUntil, setLiveUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [password, setPassword] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [liveNote, setLiveNote] = useState<string | null>(null);
  const srcRef = useRef<string | null>(null);
  const liveAbort = useRef<AbortController | null>(null);
  const stopRequested = useRef(false);

  const replaceSrc = useCallback((blob: Blob) => {
    const next = URL.createObjectURL(blob);
    if (srcRef.current) URL.revokeObjectURL(srcRef.current);
    srcRef.current = next;
    setSrc(next);
  }, []);

  useEffect(() => () => {
    if (srcRef.current) URL.revokeObjectURL(srcRef.current);
  }, []);

  useEffect(() => {
    if (mode !== 'live') return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [mode]);

  useEffect(() => {
    if (mode !== 'snapshot') return;
    let cancelled = false;
    let controller: AbortController | null = null;
    const isCancelled = () => cancelled;

    const fail = (result: CameraCallError) => {
      if (result.status === 401) {
        setPhase('auth');
        setDetail(cameraErrorMessage(401, result.error));
        return 'stop' as const;
      }
      if (result.status === 403 || result.status === 503) {
        setPhase('offline');
        setDetail(cameraErrorMessage(result.status, result.error));
        return 'stop' as const;
      }
      setPhase('offline');
      setDetail(cameraErrorMessage(result.status, result.error));
      return 'continue' as const;
    };

    const loop = async () => {
      while (!cancelled) {
        if (tabHidden()) {
          await waitUntilVisible(isCancelled);
          continue;
        }
        const started = Date.now();
        controller = new AbortController();
        try {
          const result = await fetchCameraSnapshot(camera.id, controller.signal);
          if (cancelled) return;
          if (result.ok === false) {
            if (fail(result) === 'stop') return;
          } else {
            replaceSrc(result.blob);
            setPhase('ready');
            setDetail(null);
          }
        } catch {
          if (cancelled || controller.signal.aborted) {
            /* hidden tab or retry — don't flash offline */
          } else if (!cancelled) {
            setPhase('offline');
            setDetail('Camera offline');
          }
        }
        if (cancelled) return;
        const hidden = tabHidden();
        await sleep(hidden ? 1000 : nextSnapshotDelay(Date.now() - started), isCancelled);
      }
    };

    const onHide = () => {
      if (tabHidden()) controller?.abort();
    };
    document.addEventListener('visibilitychange', onHide);
    void loop();
    return () => {
      cancelled = true;
      controller?.abort();
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [mode, camera.id, retryToken, attempt, replaceSrc]);

  useEffect(() => {
    if (mode !== 'live' || liveUntil === null) return;
    let cancelled = false;
    const isCancelled = () => cancelled;

    const run = async () => {
      while (!cancelled && Date.now() < liveUntil) {
        if (tabHidden()) {
          liveAbort.current?.abort('hidden');
          await waitUntilVisible(isCancelled);
          continue;
        }
        const controller = new AbortController();
        liveAbort.current = controller;
        const started = Date.now();
        const outcome = await consumeCameraStream(camera.id, controller.signal, blob => {
          if (!cancelled) {
            replaceSrc(blob);
            setPhase('ready');
            setDetail(current => (current && current.startsWith('Reconnect') ? null : current));
          }
        });
        if (cancelled || stopRequested.current) return;
        if (outcome.reason === 'http') {
          const status = outcome.status || 0;
          if (status === 401) {
            setPhase('auth');
            setDetail(cameraErrorMessage(401, outcome.error || 'unauthorized'));
            setMode('snapshot');
            return;
          }
          if (status === 403) {
            setPhase('offline');
            setDetail(cameraErrorMessage(403, outcome.error || 'forbidden'));
            setMode('snapshot');
            return;
          }
          if (status === 503) {
            setLiveNote(outcome.error === 'camera busy' ? 'Live view is full. Showing snapshots.' : null);
            setDetail(null);
            setPhase(srcRef.current ? 'ready' : 'loading');
            setMode('snapshot');
            return;
          }
          setDetail('Live stopped. Showing snapshots.');
          setPhase('offline');
          setMode('snapshot');
          return;
        }
        if (outcome.reason === 'no-frame' || outcome.frames === 0) {
          if (controller.signal.reason === 'hidden' || tabHidden()) continue;
          setDetail("Live didn't start. Showing snapshots.");
          setMode('snapshot');
          return;
        }
        if (cancelled || stopRequested.current || Date.now() >= liveUntil) break;
        setDetail('Reconnecting live…');
        const elapsed = Date.now() - started;
        if (elapsed < LIVE_RECONNECT_MIN_MS) {
          await sleep(LIVE_RECONNECT_MIN_MS - elapsed, isCancelled);
        }
      }
      if (!cancelled) {
        setDetail(null);
        setMode('snapshot');
      }
    };

    const onHide = () => {
      if (tabHidden()) liveAbort.current?.abort('hidden');
    };
    document.addEventListener('visibilitychange', onHide);
    void run();
    return () => {
      cancelled = true;
      liveAbort.current?.abort('stop');
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [mode, liveUntil, camera.id, replaceSrc]);

  const goLive = () => {
    if (phase === 'auth') return;
    const started = Date.now();
    stopRequested.current = false;
    setNow(started);
    setDetail(null);
    setLiveNote(null);
    setLiveUntil(started + LIVE_WINDOW_MS);
    setMode('live');
  };

  const stopLive = () => {
    stopRequested.current = true;
    liveAbort.current?.abort('stop');
    setDetail(null);
    setMode('snapshot');
  };

  const unlock = async (event: React.FormEvent) => {
    event.preventDefault();
    setUnlocking(true);
    setUnlockError('');
    const result = await mintCameraSession(user.email, password);
    setUnlocking(false);
    if (result.ok === false) {
      setUnlockError(result.status === 401
        ? "That password doesn't match this account."
        : cameraErrorMessage(result.status, result.error));
      return;
    }
    setPassword('');
    setPhase('loading');
    setDetail(null);
    setMode('snapshot');
    setAttempt(value => value + 1);
  };

  const remaining = liveUntil === null ? 0 : liveUntil - now;
  const statusLabel = mode === 'live' ? `Live · ${formatRemaining(remaining)}` : 'Snapshot';

  return (
    <div className="rounded-xl overflow-hidden border border-neutral-200 bg-black" data-testid="store-camera-tile">
      <div className="flex items-center justify-between gap-2 px-2.5 sm:px-3 py-2 bg-neutral-900">
        <span className="text-[10px] font-black uppercase tracking-widest text-white flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full shrink-0 ${mode === 'live' ? 'bg-red-500 animate-pulse' : 'bg-neutral-500'}`} />
          <span className="truncate text-[9px] leading-none tracking-normal sm:text-[10px] sm:tracking-wide">{camera.name}</span>
        </span>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[9px] font-bold uppercase tracking-widest text-neutral-400" aria-live="polite">{statusLabel}</span>
          {mode === 'live' ? (
            <button
              type="button"
              onClick={stopLive}
              className="px-2 py-1 rounded-md bg-white/10 text-white text-[9px] font-black uppercase tracking-widest hover:bg-white/20"
            >
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={goLive}
              disabled={phase === 'auth'}
              className="px-2 py-1 rounded-md bg-red-600 text-white text-[9px] font-black uppercase tracking-widest hover:bg-red-500 disabled:opacity-40"
            >
              Go live
            </button>
          )}
        </div>
      </div>

      <div className="relative aspect-video bg-neutral-950">
        {src && phase !== 'auth' && (
          <img src={src} alt={camera.name} className="w-full h-full object-contain" />
        )}

        {phase === 'ready' && mode === 'snapshot' && (
          <button
            type="button"
            onClick={goLive}
            className="absolute inset-0 cursor-pointer"
            aria-label={`Go live: ${camera.name}`}
          />
        )}

        {phase === 'loading' && !src && (
          <div className="absolute inset-0 flex items-center justify-center text-neutral-400 text-xs font-bold">
            Loading camera…
          </div>
        )}

        {phase === 'offline' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-950/90 text-center p-6">
            <AlertTriangle size={22} className="text-amber-400" />
            <p className="text-sm font-black text-white">{detail || 'Camera offline'}</p>
            <button
              type="button"
              onClick={() => {
                setPhase('loading');
                setDetail(null);
                setLiveNote(null);
                setMode('snapshot');
                setAttempt(value => value + 1);
              }}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white text-[#0F2B3C] text-[10px] font-black uppercase tracking-widest"
            >
              <RefreshCw size={12} /> Retry
            </button>
          </div>
        )}

        {phase === 'auth' && (
          <form onSubmit={unlock} className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-neutral-950 text-center p-6">
            <p className="text-sm font-black text-white">Enter your password to show this camera</p>
            <p className="text-[11px] text-neutral-400 max-w-xs">Same BrewShift password. It is checked on the server once, then this login keeps the cameras on.</p>
            <label className="sr-only" htmlFor={`camera-password-${camera.id}`}>Password</label>
            <input
              id={`camera-password-${camera.id}`}
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={event => setPassword(event.target.value)}
              className="w-full max-w-xs p-3 rounded-lg bg-neutral-900 border border-neutral-700 text-sm text-white"
            />
            {unlockError && <p className="text-[11px] text-amber-300 font-medium">{unlockError}</p>}
            <button
              type="submit"
              disabled={unlocking || password.length === 0}
              className="px-4 py-2 rounded-lg bg-white text-[#0F2B3C] text-[10px] font-black uppercase tracking-widest disabled:opacity-50"
            >
              {unlocking ? 'Checking…' : 'View camera'}
            </button>
          </form>
        )}
      </div>

      <p className="px-3 py-2 bg-neutral-900 text-[10px] text-neutral-500 font-medium">
        {mode === 'live'
          ? 'Live stops after 3 minutes so the store connection is not held open.'
          : 'Stills refresh as each one finishes. Go live only when you need motion.'}
        {detail && mode === 'live' ? ` ${detail}` : ''}
        {liveNote && mode === 'snapshot' ? ` ${liveNote}` : ''}
      </p>
    </div>
  );
};

const CameraSection: React.FC<CameraSectionProps> = ({ currentStoreId, currentUser }) => {
  const [retryToken, setRetryToken] = useState(0);
  const [listed, setListed] = useState<CameraTile[] | null>(null);
  const canView = !!currentUser && roleCanViewCamera(currentUser.role);
  const tiles = camerasToShow(currentStoreId, listed);

  useEffect(() => {
    if (!canView) return;
    let cancelled = false;
    const controller = new AbortController();
    const load = async () => {
      try {
        const result = await fetchCameraList(controller.signal);
        if (cancelled) return;
        setListed(result.ok ? result.cameras : null);
      } catch {
        if (!cancelled) setListed(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [canView, currentStoreId, retryToken]);

  if (!currentUser || !canView || tiles.length === 0) return null;

  return (
    <section className="bg-white p-4 md:p-6 rounded-xl border border-neutral-100 shadow-sm" aria-label="Store cameras">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2 bg-blue-50 text-blue-600 rounded-xl"><Video size={20} /></div>
        <div>
          <h2 className="text-lg md:text-xl font-black text-[#0F2B3C] uppercase tracking-tight">Live Cameras</h2>
          <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest">Drive-thru</p>
        </div>
        <button
          type="button"
          onClick={() => setRetryToken(token => token + 1)}
          className="ml-auto text-[9px] font-bold uppercase tracking-wide text-blue-600 hover:text-blue-700 inline-flex items-center gap-1"
        >
          <RefreshCw size={12} /> Retry
        </button>
      </div>
      <div className={`grid gap-4 ${tiles.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
        {tiles.map(camera => (
          <CameraTileView key={`${camera.id}-${retryToken}`} camera={camera} user={currentUser} retryToken={retryToken} />
        ))}
      </div>
    </section>
  );
};

export function userCanViewCameras(role: UserRole | string | null | undefined): boolean {
  return roleCanViewCamera(role);
}

export default CameraSection;
