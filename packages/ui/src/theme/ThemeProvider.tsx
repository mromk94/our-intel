'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { ThemeName } from '@our-intel/design-tokens';

export interface ThemeContextValue {
  theme: ThemeName;
  resolvedTheme: ThemeName;
  setTheme: (theme: ThemeName | 'system') => void;
  toggle: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);
const STORAGE_KEY = 'our-intel-theme';

function systemTheme(): ThemeName {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/**
 * Theme provider — dark-first. Applies `data-oi-theme` to <html>, persists
 * choice in localStorage, and follows the OS when set to 'system'.
 * Wrap once per app; components consume CSS vars so no re-render is needed
 * beyond the provider itself.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreference] = useState<ThemeName | 'system'>('system');
  const [resolved, setResolved] = useState<ThemeName>('dark');

  useEffect(() => {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'dark' || stored === 'light' || stored === 'system') {
      setPreference(stored);
    }
  }, []);

  useEffect(() => {
    const apply = () => setResolved(preference === 'system' ? systemTheme() : preference);
    apply();
    if (preference !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [preference]);

  useEffect(() => {
    document.documentElement.dataset.oiTheme = resolved;
  }, [resolved]);

  const setTheme = useCallback((theme: ThemeName | 'system') => {
    setPreference(theme);
    window.localStorage.setItem(STORAGE_KEY, theme);
  }, []);

  const toggle = useCallback(() => {
    setTheme(resolved === 'dark' ? 'light' : 'dark');
  }, [resolved, setTheme]);

  const value = useMemo(
    () => ({ theme: preference === 'system' ? resolved : preference, resolvedTheme: resolved, setTheme, toggle }),
    [preference, resolved, setTheme, toggle],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
