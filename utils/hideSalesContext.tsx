import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import {
  HIDE_SALES_STORAGE_KEY,
  demoQueryForcesHide,
  readVercelEnv,
  resolveHideSales,
} from './hideSales';

interface HideSalesState {
  hidden: boolean;
  /** ?demo=1 keeps sales hidden even if this device previously chose to show them. */
  forced: boolean;
  toggle: () => void;
}

const HideSalesContext = createContext<HideSalesState | null>(null);

function readStored(): string | null {
  try {
    return localStorage.getItem(HIDE_SALES_STORAGE_KEY);
  } catch {
    return null;
  }
}

function initialHidden(): boolean {
  if (typeof window === 'undefined') return false;
  return resolveHideSales({
    search: window.location.search,
    stored: readStored(),
    vercelEnv: readVercelEnv(),
  });
}

export function HideSalesProvider({ children }: { children: React.ReactNode }) {
  const forced = typeof window !== 'undefined' && demoQueryForcesHide(window.location.search);
  const [hidden, setHidden] = useState(initialHidden);

  const toggle = useCallback(() => {
    if (forced) return;
    setHidden(prev => {
      const next = !prev;
      try {
        localStorage.setItem(HIDE_SALES_STORAGE_KEY, next ? '1' : '0');
      } catch {
        /* private mode */
      }
      return next;
    });
  }, [forced]);

  const value = useMemo<HideSalesState>(
    () => ({ hidden: forced || hidden, toggle, forced }),
    [forced, hidden, toggle]
  );

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.hideSales = value.hidden ? 'on' : 'off';
    root.dataset.vercelEnv = readVercelEnv() || 'local';
  }, [value.hidden]);

  return <HideSalesContext.Provider value={value}>{children}</HideSalesContext.Provider>;
}

export function useHideSales(): HideSalesState {
  const ctx = useContext(HideSalesContext);
  const [fallback] = useState(initialHidden);
  if (ctx) return ctx;
  const forced = typeof window !== 'undefined' && demoQueryForcesHide(window.location.search);
  return { hidden: forced || fallback, toggle: () => {}, forced };
}

export function HideSalesToggle({ tone = 'light', size = 14 }: { tone?: 'light' | 'dark'; size?: number }) {
  const { hidden, toggle, forced } = useHideSales();
  const label = hidden ? 'Show sales' : 'Hide sales';
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={hidden}
      aria-label={label}
      title={forced ? 'Sales stay hidden while ?demo=1 is in the URL' : label}
      className={
        tone === 'dark'
          ? 'p-1 rounded-md text-green-200/80 hover:text-white hover:bg-white/10'
          : 'p-0.5 rounded-md text-green-700 hover:bg-green-500/15'
      }
    >
      {hidden ? <EyeOff size={size} aria-hidden /> : <Eye size={size} aria-hidden />}
    </button>
  );
}
