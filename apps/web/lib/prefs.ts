'use client';

/**
 * Personalization preferences (Prompt 13) — a typed view over
 * `user_preferences.personalization`. Server is source of truth for signed-in
 * users; a localStorage mirror keeps prefs instant on reload and works for
 * anonymous sessions. Writes are merged-patch via PATCH /v1/users/me/personalization.
 */

import { api, getToken } from './api';

export type FeedSegment = 'for-you' | 'following' | 'global';
export type Density = 'comfortable' | 'compact';
export type Autoplay = 'wifi' | 'always' | 'never';
export type Motion = 'full' | 'reduced' | 'minimal';

export interface Shortcut {
  label: string;
  href: string;
}

export interface Prefs {
  feed: {
    defaultSegment: FeedSegment;
    defaultSort: 'ranked' | 'new';
    density: Density;
    autoplay: Autoplay;
  };
  interface: {
    motion: Motion;
    /** Beginner guidance — hints, tours, explanations. Off = pro mode. */
    guidance: boolean;
  };
  /** Default map area — geo ids the map page can consume. */
  map: { countryId?: string; adminAreaId?: string; label?: string };
  /** Pinned destinations rendered as chips on the feed head. */
  shortcuts: Shortcut[];
}

export const DEFAULT_PREFS: Prefs = {
  feed: { defaultSegment: 'for-you', defaultSort: 'ranked', density: 'comfortable', autoplay: 'wifi' },
  interface: { motion: 'full', guidance: true },
  map: {},
  shortcuts: [
    { label: 'Around You', href: '/around' },
    { label: 'Incident Rooms', href: '/incidents' },
    { label: 'Your Briefing', href: '/briefing' },
    { label: 'Help & Learn', href: '/help' },
    { label: 'My Area', href: '/map' },
    { label: 'Saved Intel', href: '/collections' },
  ],
};

const KEY = 'oi-prefs-v1';
const listeners = new Set<() => void>();
let cache: Prefs | null = null;
let fetched = false;

function normalize(raw: unknown): Prefs {
  const r = (raw ?? {}) as Partial<Prefs>;
  return {
    feed: { ...DEFAULT_PREFS.feed, ...(r.feed ?? {}) },
    interface: { ...DEFAULT_PREFS.interface, ...(r.interface ?? {}) },
    map: { ...(r.map ?? {}) },
    shortcuts: Array.isArray(r.shortcuts) ? r.shortcuts.filter((s) => s?.label && s?.href).slice(0, 8) : DEFAULT_PREFS.shortcuts,
  };
}

function readLocal(): Prefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return normalize(JSON.parse(raw));
  } catch { /* corrupted */ }
  return DEFAULT_PREFS;
}

function writeLocal(p: Prefs) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* quota */ }
}

/** Current prefs — synchronous, local-first. */
export function getPrefs(): Prefs {
  if (!cache) cache = typeof window === 'undefined' ? DEFAULT_PREFS : readLocal();
  return cache;
}

/**
 * Pull the server copy once per session (signed-in only) — prefers server
 * truth, mirrors it locally so the next load is instant.
 */
export async function fetchPrefs(): Promise<Prefs> {
  if (fetched || typeof window === 'undefined' || !getToken()) return getPrefs();
  fetched = true;
  const r = await api.get<{ preferences?: { personalization?: unknown } }>('/v1/users/me');
  if (r.ok && r.data?.preferences?.personalization) {
    cache = normalize(r.data.preferences.personalization);
    writeLocal(cache);
    listeners.forEach((fn) => fn());
  }
  return getPrefs();
}

/** Merge-patch prefs — local mirror updates immediately (optimistic). */
export async function updatePrefs(patch: {
  feed?: Partial<Prefs['feed']>;
  interface?: Partial<Prefs['interface']>;
  map?: Prefs['map'];
  shortcuts?: Shortcut[];
}): Promise<Prefs> {
  const merged: Prefs = {
    ...getPrefs(),
    ...patch,
    feed: { ...getPrefs().feed, ...(patch.feed ?? {}) },
    interface: { ...getPrefs().interface, ...(patch.interface ?? {}) },
    map: { ...getPrefs().map, ...(patch.map ?? {}) },
  };
  cache = merged;
  writeLocal(merged);
  listeners.forEach((fn) => fn());
  if (getToken()) {
    await api.patch('/v1/users/me/personalization', { personalization: merged });
  }
  return merged;
}

import { useSyncExternalStore } from 'react';

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function usePrefs(): Prefs {
  if (typeof window !== 'undefined' && !fetched) void fetchPrefs();
  return useSyncExternalStore(subscribe, getPrefs, () => DEFAULT_PREFS);
}
