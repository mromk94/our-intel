'use client';

/**
 * Adaptive network layer (Prompt 09).
 *
 * Classifies connection quality from platform hints (Network Information
 * API) combined with *observed* request latency/failure samples — a
 * "connected" device can still have no working internet, and Wi-Fi can
 * be slow. Feeds the banner, adaptive loading, and Data Saver.
 *
 *   excellent  — fast, no recent failures
 *   good       — healthy 4g-class link
 *   limited    — usable but slow (3g-class or observed >1.2s p75)
 *   poor       — very slow / dropping (2g-class or observed >2.5s p75)
 *   offline    — navigator.onLine false or sustained request failure
 *   unknown    — not enough signal yet
 */

export type NetQuality = 'excellent' | 'good' | 'limited' | 'poor' | 'offline' | 'unknown';

/** Network Information API — not yet in the standard TS DOM lib. */
interface ConnectionInfo {
  effectiveType?: 'slow-2g' | '2g' | '3g' | '4g';
  saveData?: boolean;
  addEventListener?: (type: string, fn: () => void) => void;
}

interface Sample { t: number; ms: number; ok: boolean }

export interface NetState {
  quality: NetQuality;
  dataSaver: boolean;
  /** True when media should defer to text-first loading. */
  constrained: boolean;
}

const SAVER_KEY = 'oi-data-saver';
const MAX_SAMPLES = 20;
const SAMPLE_WINDOW_MS = 90_000;

class NetMonitor {
  quality: NetQuality = 'unknown';
  /** User-chosen Data Saver or platform saveData. */
  dataSaver = false;
  private samples: Sample[] = [];
  private listeners = new Set<() => void>();
  private installed = false;
  /** QA override — net.simulate('poor') forces a class, null clears. */
  private simulated: NetQuality | null = null;
  /** Stable snapshot for useSyncExternalStore — updated on every emit. */
  private snapshot: NetState = { quality: 'unknown', dataSaver: false, constrained: false };

  get state(): NetState { return this.snapshot; }

  private refresh() {
    this.snapshot = {
      quality: this.quality,
      dataSaver: this.dataSaver,
      constrained:
        this.dataSaver || this.quality === 'poor' || this.quality === 'limited' || this.quality === 'offline',
    };
  }

  install() {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    try {
      this.dataSaver = localStorage.getItem(SAVER_KEY) === '1';
    } catch { /* ignore */ }
    const conn = this.connection();
    if (conn?.saveData) this.dataSaver = true;
    window.addEventListener('online', () => this.recheck());
    window.addEventListener('offline', () => this.recheck());
    conn?.addEventListener?.('change', () => this.recheck());
    this.recheck();
    this.refresh();
  }

  private connection(): ConnectionInfo | undefined {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { connection?: ConnectionInfo })
      : undefined;
    return nav?.connection;
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  private emit() {
    this.refresh();
    for (const fn of this.listeners) fn();
  }

  /** Record an observed request outcome — the honest half of classification. */
  record(ms: number, ok: boolean) {
    const now = Date.now();
    this.samples = [...this.samples.filter((s) => now - s.t < SAMPLE_WINDOW_MS), { t: now, ms, ok }];
    this.samples = this.samples.slice(-MAX_SAMPLES);
    this.recheck();
  }

  private recheck() {
    const next = this.classify();
    if (next !== this.quality) {
      this.quality = next;
      this.emit();
    }
  }

  private classify(): NetQuality {
    if (this.simulated) return this.simulated;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'offline';

    const recent = this.samples;
    if (recent.length >= 3 && recent.filter((s) => !s.ok).length / recent.length >= 0.6) {
      return 'offline'; // connected but nothing actually works
    }

    return this.fromHints(this.connection()?.effectiveType, recent);
  }

  private fromHints(effectiveType: string | undefined, samples: Sample[]): NetQuality {
    if (effectiveType === 'slow-2g' || effectiveType === '2g') return 'poor';
    const p75 = this.p75(samples);
    if (effectiveType === '3g' || p75 > 2500) return p75 > 4000 ? 'poor' : 'limited';
    if (p75 > 1200) return 'limited';
    if (samples.length === 0 && !effectiveType) return 'unknown';
    if (effectiveType === '4g' || (p75 > 0 && p75 <= 400)) return 'excellent';
    return 'good';
  }

  private p75(samples: Sample[]): number {
    const ok = samples.filter((s) => s.ok).map((s) => s.ms).sort((a, b) => a - b);
    if (!ok.length) return 0;
    return ok[Math.min(ok.length - 1, Math.floor(ok.length * 0.75))];
  }

  /**
   * QA hook (Prompt 09 §8) — force a classification for simulated
   * conditions: `net.simulate('poor')` → text-first, short timeouts,
   * banner. `net.simulate(null)` returns to real observation.
   */
  simulate(q: NetQuality | null) {
    this.simulated = q;
    this.quality = q ?? this.classify();
    this.emit();
  }

  setDataSaver(on: boolean) {
    this.dataSaver = on;
    try { localStorage.setItem(SAVER_KEY, on ? '1' : '0'); } catch { /* ignore */ }
    this.emit();
  }

  /** True when media should be deferred to text-first loading. */
  get constrained() {
    return this.dataSaver || this.quality === 'poor' || this.quality === 'limited' || this.quality === 'offline';
  }

  /** Suggested timeout per attempt, shorter when the link is bad. */
  get timeoutMs() {
    return this.constrained ? 6_000 : 12_000;
  }
}

export const net = new NetMonitor();

// ---------------------------------------------------------------------------
// React hook

import { useSyncExternalStore } from 'react';

const SERVER_SNAPSHOT: NetState = { quality: 'unknown', dataSaver: false, constrained: false };

export function useNetwork(): NetState & { setDataSaver: (on: boolean) => void } {
  net.install();
  const s = useSyncExternalStore(
    (fn) => net.subscribe(fn),
    () => net.state,
    () => SERVER_SNAPSHOT,
  );
  return { ...s, setDataSaver: (on) => net.setDataSaver(on) };
}

// ---------------------------------------------------------------------------
// Retry with exponential backoff + jitter + per-attempt timeout.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Retryable statuses: transport failure, rate limiting, 5xx. 4xx is permanent. */
const retryableStatus = (s: number) => s === 0 || s === 408 || s === 429 || s >= 500;

export async function withRetry<T>(
  fn: (signal: AbortSignal) => Promise<{ ok: boolean; status: number } & T>,
  { attempts = 3 }: { attempts?: number } = {},
): Promise<{ ok: boolean; status: number } & T> {
  let last!: { ok: boolean; status: number } & T;
  for (let i = 0; i < attempts; i++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), net.timeoutMs);
    try {
      last = await fn(ctrl.signal);
      if (last.ok || !retryableStatus(last.status)) return last;
    } catch {
      last = { ok: false, status: 0 } as { ok: boolean; status: number } & T;
    } finally {
      clearTimeout(timer);
    }
    if (i < attempts - 1) {
      // 300→600→1200ms base, capped 4s, ±40% jitter.
      const base = Math.min(300 * 2 ** i, 4000);
      await sleep(base * (0.6 + Math.random() * 0.8));
    }
  }
  return last;
}

/** New idempotency key — one per draft/queued item, not per attempt. */
export function idempotencyKey(): string {
  return (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
}
