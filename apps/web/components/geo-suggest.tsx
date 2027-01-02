'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import { Anchored } from '@our-intel/ui';
import { api } from '../lib/api';
import { IPin } from './icons';

export interface GeoHit {
  type: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK' | string;
  id: string;
  name: string;
  path?: string[];
  population?: number | null;
}

const KIND_LABEL: Record<string, string> = {
  COUNTRY: 'Country',
  ADMIN_AREA: 'Region',
  LOCALITY: 'City',
  LANDMARK: 'Place',
};

export interface GeoSuggestProps {
  /** Controlled query text — preserved untouched when dismissed. */
  value: string;
  onQueryChange: (q: string) => void;
  onPick: (hit: GeoHit) => void;
  placeholder?: string;
  'aria-label'?: string;
  autoFocus?: boolean;
  /** Fetch cap + display cap (default 8). */
  limit?: number;
  /** Post-filter results — e.g. routes excludes COUNTRY. */
  filter?: (hit: GeoHit) => boolean;
  /** Anchor the panel to a different element than the input (e.g. a pill). */
  anchorRef?: RefObject<HTMLElement | null>;
  className?: string;
  inputClassName?: string;
  /** Content rendered after the input inside the wrapper (e.g. clear button). */
  trailing?: ReactNode;
}

type PanelState = 'searching' | 'error' | 'empty' | 'hits';

/**
 * Geo search combobox — the single suggestion implementation for every
 * place-picker surface (report composer, map, around, briefing,
 * preferences, collections, routes).
 *
 * - Anchored, portaled panel: opaque, elevated, collision-aware — escapes
 *   clipping/stacking-context bugs by construction.
 * - Full combobox semantics: arrow-key navigation, Enter selects, Escape
 *   dismisses without touching the typed text.
 * - Explicit searching / empty / error states inside the panel.
 */
export function GeoSuggest({
  value,
  onQueryChange,
  onPick,
  placeholder = 'Search a place — country, region, city, landmark…',
  'aria-label': ariaLabel = 'Search for a place',
  autoFocus,
  limit = 8,
  filter,
  anchorRef,
  className,
  inputClassName = 'oi-input',
  trailing,
}: GeoSuggestProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const anchor = anchorRef ?? (inputRef as RefObject<HTMLElement | null>);

  const [hits, setHits] = useState<GeoHit[]>([]);
  const [status, setStatus] = useState<PanelState>('hits');
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [active, setActive] = useState(-1);
  const seq = useRef(0);

  // Debounced, sequence-guarded fetch — a slower earlier response can never
  // overwrite the newest results.
  useEffect(() => {
    const q = value.trim();
    const my = ++seq.current;
    setActive(-1);
    if (q.length < 2) {
      setHits([]); setOpen(false); setDismissed(false);
      return;
    }
    setStatus('searching');
    setOpen(true);
    const t = setTimeout(() => {
      void api
        .get<GeoHit[] | { items?: GeoHit[] }>(
          `/v1/geography/search?q=${encodeURIComponent(q)}&limit=${limit}`)
        .then((r) => {
          if (my !== seq.current) return;
          if (!r.ok) { setStatus('error'); setHits([]); return; }
          const rows = (Array.isArray(r.data) ? r.data : r.data?.items ?? [])
            .filter((h) => !filter || filter(h));
          setHits(rows);
          setStatus(rows.length ? 'hits' : 'empty');
        });
    }, 250);
    return () => clearTimeout(t);
  }, [value, limit, filter]);

  const pick = useCallback(
    (h: GeoHit) => { setOpen(false); setHits([]); onPick(h); },
    [onPick],
  );

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open || status !== 'hits') {
      if (e.key === 'ArrowDown' && hits.length) { setOpen(true); e.preventDefault(); }
      return;
    }
    switch (e.key) {
      case 'ArrowDown':
        setActive((a) => (a + 1) % hits.length); e.preventDefault(); break;
      case 'ArrowUp':
        setActive((a) => (a <= 0 ? hits.length - 1 : a - 1)); e.preventDefault(); break;
      case 'Home': setActive(0); e.preventDefault(); break;
      case 'End': setActive(hits.length - 1); e.preventDefault(); break;
      case 'Enter':
        if (active >= 0 && hits[active]) { pick(hits[active]); e.preventDefault(); }
        break;
      case 'Escape':
        // stopPropagation — a parent Anchored layer (e.g. the Around/Routes
        // picker popover) must stay open; only the suggestion list dismisses.
        setDismissed(true); setOpen(false); e.preventDefault(); e.stopPropagation(); break;
    }
  };

  // Keep the active option visible while arrowing.
  useEffect(() => {
    if (active < 0) return;
    document
      .getElementById(`${listId}-opt-${active}`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  const showPanel = open && !dismissed && value.trim().length >= 2;

  return (
    <div className={className} style={{ minWidth: 0 }}>
      <input
        ref={inputRef}
        className={inputClassName}
        role="combobox"
        aria-expanded={showPanel}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-opt-${active}` : undefined}
        aria-autocomplete="list"
        aria-label={ariaLabel}
        autoFocus={autoFocus}
        autoComplete="off"
        value={value}
        onChange={(e) => { setDismissed(false); onQueryChange(e.target.value); }}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
      />
      {trailing}
      <Anchored
        anchorRef={anchor}
        open={showPanel}
        onClose={() => { setDismissed(true); setOpen(false); }}
        id={listId}
        role="listbox"
        maxHeight={Math.min(320, 6 * 46 + 8)}
      >
        {status === 'searching' && (
          <p className="oi-popover__status">Searching places…</p>
        )}
        {status === 'error' && (
          <p className="oi-popover__status oi-popover__status--error">
            Couldn’t search right now — check your connection and try again.
          </p>
        )}
        {status === 'empty' && (
          <p className="oi-popover__status">
            No places match “{value.trim()}” — check the spelling.
          </p>
        )}
        {status === 'hits' &&
          hits.map((h, i) => (
            <button
              key={`${h.type}-${h.id}`}
              id={`${listId}-opt-${i}`}
              type="button"
              role="option"
              aria-selected={i === active}
              className={`oi-hit${i === active ? ' oi-hit--active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => pick(h)}
            >
              <IPin size={14} style={{ color: 'var(--oi-text-tertiary)', flex: 'none' }} />
              <span className="oi-hit__body">
                <span className="oi-hit__name">{h.name}</span>
                {!!h.path?.length && (
                  <span className="oi-hit__path">
                    {h.path.filter((p) => p !== h.name).join(' · ')}
                  </span>
                )}
              </span>
              <span className="oi-hit__kind">
                {KIND_LABEL[h.type] ?? h.type.toLowerCase().replace('_', ' ')}
              </span>
            </button>
          ))}
      </Anchored>
    </div>
  );
}
