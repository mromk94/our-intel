'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface MenuItem {
  label: string;
  hint?: string;
  icon?: ReactNode;
  danger?: boolean;
  onSelect: () => void;
}

/**
 * Lightweight anchored dropdown — trigger + popover list. Esc / backdrop /
 * item-select close it. Used for pin groups (Around You → My area) and card
 * overflow menus. position: absolute inside a relatively-positioned wrapper.
 */
export function Menu({ trigger, items, align = 'start', label }: {
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    const onDown = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close();
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open, close]);

  return (
    <div ref={root} className={`oi-menu${open ? ' oi-menu--open' : ''}`}>
      <button
        type="button"
        className="oi-menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
      >
        {trigger}
      </button>
      {open && (
        <div className={`oi-menu__pop${align === 'end' ? ' oi-menu__pop--end' : ''}`} role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={`oi-menu__item${it.danger ? ' oi-menu__item--danger' : ''}`}
              onClick={(e) => { e.stopPropagation(); close(); it.onSelect(); }}
            >
              {it.icon && <span className="oi-menu__icon" aria-hidden="true">{it.icon}</span>}
              <span>
                <span className="oi-menu__label">{it.label}</span>
                {it.hint && <span className="oi-menu__hint">{it.hint}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
