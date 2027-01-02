'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  IBookmark,
  IBolt,
  IX,
  IMap,
  IPin,
  IPlus,
  ISearch,
  ISettings,
} from './icons';

interface Action {
  key: string;
  icon: ReactNode;
  label: string;
  href: string;
  /** Routes where this action is irrelevant and hidden. */
  hiddenOn?: string[];
}

const ACTIONS: Action[] = [
  { key: 'report', icon: <IPlus />, label: 'Report something', href: '/report', hiddenOn: ['/report'] },
  { key: 'search', icon: <ISearch />, label: 'Search an area or topic', href: '/search', hiddenOn: ['/search'] },
  { key: 'nearby', icon: <IMap />, label: 'View nearby Intel', href: '/map', hiddenOn: ['/map'] },
  { key: 'saved', icon: <IBookmark />, label: 'Open saved reports', href: '/collections', hiddenOn: ['/collections'] },
  { key: 'follow', icon: <IPin />, label: 'Follow a location', href: '/trends' },
];

const HIDDEN_KEY = 'oi-qa-hidden';

/**
 * Floating quick-action surface (Prompt 07) — a speed-dial FAB that
 * exposes the handful of things people most often want next. Contextual:
 * actions that would navigate to the current screen are skipped.
 * Customizable: actions can be hidden via the "Customise" toggle and are
 * remembered in localStorage.
 */
export function QuickActions() {
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [hidden, setHidden] = useState<string[]>([]);

  useEffect(() => {
    try { setHidden(JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]')); } catch { /* ignore */ }
  }, []);

  useEffect(() => { setOpen(false); setCustomizing(false); }, [pathname]);

  const persist = (next: string[]) => {
    setHidden(next);
    try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };

  const visible = ACTIONS.filter(
    (a) => !hidden.includes(a.key) && !(a.hiddenOn ?? []).some((p) => pathname.startsWith(p)),
  );
  // Full-bleed surfaces — the fab would sit on top of the clip's own rail.
  if (pathname.startsWith('/clips')) return null;
  // Focused task surfaces — the fab overlaps the composer's primary CTA.
  if (pathname.startsWith('/report')) return null;
  if (visible.length === 0 && !open) return null;

  return (
    <div className={`oi-qa${open ? ' open' : ''}`}>
      {open && (
        <div className="oi-qa__menu" role="menu" aria-label="Quick actions">
          {customizing ? (
            <>
              <p className="oi-caption" style={{ marginBottom: 4 }}>Show or hide actions</p>
              {ACTIONS.map((a) => (
                <button key={a.key} type="button" className="oi-qa__item"
                  onClick={() => persist(
                    hidden.includes(a.key) ? hidden.filter((k) => k !== a.key) : [...hidden, a.key],
                  )}>
                  <span aria-hidden="true">{hidden.includes(a.key) ? '☐' : '☑'}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>{a.icon} {a.label}</span>
                </button>
              ))}
              <button type="button" className="oi-qa__item" onClick={() => setCustomizing(false)}>
                <span style={{ color: 'var(--oi-accent-primary)' }}>Done</span>
              </button>
            </>
          ) : (
            <>
              {visible.map((a, i) => (
                <button key={a.key} type="button" role="menuitem" className="oi-qa__item"
                  style={{ animationDelay: `${i * 30}ms` }}
                  onClick={() => { setOpen(false); router.push(a.href); }}>
                  <span className="oi-qa__icon" aria-hidden="true">{a.icon}</span>
                  <span>{a.label}</span>
                </button>
              ))}
              <button type="button" className="oi-qa__item oi-qa__customise"
                style={{ animationDelay: `${visible.length * 30}ms` }}
                onClick={() => setCustomizing(true)}>
                <span className="oi-qa__icon" aria-hidden="true"><ISettings /></span>
                <span>Customise…</span>
              </button>
            </>
          )}
        </div>
      )}
      <button
        type="button"
        className={`oi-qa__fab${open ? ' on' : ''}`}
        aria-label={open ? 'Close quick actions' : 'Quick actions'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? <IX size={20} strokeWidth={1.8} /> : <IBolt size={22} strokeWidth={1.8} />}
      </button>
    </div>
  );
}
