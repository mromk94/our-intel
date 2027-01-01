'use client';

/**
 * Local-first layer (Prompt 09).
 *
 * - Content cache: feed pages, report details, the viewer profile —
 *   timestamped so stale content is always labelled, never silently
 *   presented as fresh.
 * - Outbox: reports composed offline queue here (text in localStorage,
 *   media blobs in IndexedDB) and flush on reconnect or next launch.
 *   States are honest: a report only shows "published" after the backend
 *   confirms it.
 */

import { api, getToken } from './api';
import { idempotencyKey } from './net';

// ---------------------------------------------------------------------------
// Content cache (localStorage — small JSON payloads only)

const CACHE_PREFIX = 'oi-cache-';

export interface Cached<T> {
  savedAt: number;
  data: T;
}

export function cacheSet<T>(key: string, data: T) {
  try {
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ savedAt: Date.now(), data } satisfies Cached<T>));
  } catch { /* quota — drop silently, cache is best-effort */ }
}

export function cacheGet<T>(key: string): Cached<T> | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    return raw ? (JSON.parse(raw) as Cached<T>) : null;
  } catch {
    return null;
  }
}

export function cacheAge(savedAt: number): string {
  const m = Math.floor((Date.now() - savedAt) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export const cacheKeys = {
  feed: (segment: string, sort: string) => `feed-${segment}-${sort}`,
  intel: (id: string) => `intel-${id}`,
  me: 'me',
};

// ---------------------------------------------------------------------------
// Outbox — queued offline submissions

export type OutboxStatus = 'saved' | 'queued' | 'uploading' | 'failed' | 'published';

export interface OutboxItem {
  id: string;
  idempotencyKey: string;
  createdAt: number;
  status: OutboxStatus;
  /** Report fields — mirrors the composer draft body. */
  report: Record<string, unknown>;
  /** IndexedDB keys of queued media (empty when no media was attached). */
  mediaKeys: string[];
  mediaNames: string[];
  error?: string;
  publicRef?: string;
}

const OUTBOX_KEY = 'oi-outbox';

export function outboxList(): OutboxItem[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]') as OutboxItem[];
  } catch {
    return [];
  }
}

function outboxSave(items: OutboxItem[]) {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(items)); } catch { /* ignore */ }
}

function outboxUpdate(id: string, patch: Partial<OutboxItem>) {
  outboxSave(outboxList().map((i) => (i.id === id ? { ...i, ...patch } : i)));
}

export function outboxRemove(id: string) {
  outboxSave(outboxList().filter((i) => i.id !== id));
}

/** Queue a report for later sync. Returns the item. */
export async function outboxEnqueue(
  report: Record<string, unknown>,
  media: File[],
): Promise<OutboxItem> {
  const item: OutboxItem = {
    id: crypto.randomUUID?.() ?? `${Date.now()}`,
    idempotencyKey: idempotencyKey(),
    createdAt: Date.now(),
    status: 'queued',
    report,
    mediaKeys: [],
    mediaNames: media.map((f) => f.name),
  };
  for (const f of media) {
    const key = `media-${item.id}-${item.mediaKeys.length}`;
    try {
      await blobPut(key, f);
      item.mediaKeys.push(key);
    } catch {
      // Blob store unavailable — report still queues text-only; names kept
      // so the user knows media didn't make it.
    }
  }
  outboxSave([...outboxList(), item]);
  return item;
}

// ---------------------------------------------------------------------------
// IndexedDB blob store for queued media

const DB_NAME = 'oi-offline';
const DB_STORE = 'blobs';

function blobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function blobPut(key: string, blob: Blob): Promise<void> {
  const db = await blobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(blob, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function blobGet(key: string): Promise<Blob | null> {
  const db = await blobDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const req = tx.objectStore(DB_STORE).get(key);
    req.onsuccess = () => resolve((req.result as Blob) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function blobDel(key: string): Promise<void> {
  const db = await blobDb();
  return new Promise((resolve) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

// ---------------------------------------------------------------------------
// Flush — revalidate auth, re-upload queued media, publish once.

let flushing = false;

export async function outboxFlush(onItem?: (item: OutboxItem) => void): Promise<number> {
  if (flushing || typeof navigator !== 'undefined' && !navigator.onLine) return 0;
  flushing = true;
  let sent = 0;
  try {
    if (!getToken()) return 0; // revalidate auth — nothing sends signed out
    for (const item of outboxList().filter((i) => i.status === 'queued' || i.status === 'failed')) {
      outboxUpdate(item.id, { status: 'uploading', error: undefined });
      try {
        // 1. Create the server draft (single attempt — no blind retries).
        const draft = await api.post<{ id: string }>(
          '/v1/intel/drafts',
          { ...item.report, clientKey: item.idempotencyKey },
          true,
          { headers: { 'Idempotency-Key': item.idempotencyKey } },
        );
        if (!draft.ok || !draft.data?.id) {
          // Permanent failures (4xx) stop retrying; transport stays queued.
          outboxUpdate(item.id, {
            status: draft.status >= 400 && draft.status < 500 ? 'failed' : 'queued',
            error: draft.error,
          });
          continue;
        }
        const draftId = draft.data.id;

        // 2. Upload queued media via the sign → PUT → complete flow (same
        //    contract as the composer). Media is best-effort — a failure
        //    still allows publish; the entry reports what made it.
        for (const [i, key] of item.mediaKeys.entries()) {
          const blob = await blobGet(key).catch(() => null);
          if (!blob) continue;
          const name = item.mediaNames[i] ?? 'media';
          const kind = name.match(/\.(mp4|mov|webm|m4v)$/i) ? 'VIDEO'
            : name.match(/\.(mp3|m4a|aac|wav|ogg)$/i) ? 'AUDIO' : 'IMAGE';
          const sign = await api.post<{ mediaId: string; url: string; headers: Record<string, string> }>(
            `/v1/intel/${draftId}/media/sign`,
            { kind, contentType: blob.type || 'application/octet-stream', byteSize: blob.size },
          );
          if (!sign.ok || !sign.data) continue;
          const put = await fetch(sign.data.url, {
            method: 'PUT', headers: sign.data.headers ?? {}, body: blob,
          }).then((r) => r.ok).catch(() => false);
          if (!put) continue;
          const done = await api.post(`/v1/intel/${draftId}/media/${sign.data.mediaId}/complete`);
          if (done.ok) void blobDel(key);
        }

        // 3. Publish — same draftId makes a retry safe.
        const pub = await api.post<{ id: string; publicRef: string }>(
          `/v1/intel/${draftId}/publish`,
          undefined,
          true,
          { retry: true },
        );
        if (pub.ok && pub.data) {
          outboxUpdate(item.id, { status: 'published', publicRef: pub.data.publicRef });
          for (const k of item.mediaKeys) void blobDel(k);
          sent++;
        } else {
          outboxUpdate(item.id, {
            status: pub.status >= 400 && pub.status < 500 ? 'failed' : 'queued',
            error: pub.error,
          });
        }
      } catch {
        outboxUpdate(item.id, { status: 'queued' });
      }
      const done = outboxList().find((i) => i.id === item.id);
      if (done) onItem?.(done);
    }
  } finally {
    flushing = false;
  }
  return sent;
}

/** Install auto-flush on reconnect + a slow sweep for edge cases. */
let flushInstalled = false;
export function installOutboxFlush(onItem?: (item: OutboxItem) => void) {
  if (flushInstalled || typeof window === 'undefined') return;
  flushInstalled = true;
  window.addEventListener('online', () => void outboxFlush(onItem));
  setInterval(() => void outboxFlush(onItem), 60_000);
  void outboxFlush(onItem); // queue recovery after app restart
}
