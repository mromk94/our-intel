'use client';

/**
 * Client performance telemetry — collects web-vital and app-level timing
 * signals, keeps a local ring buffer for the Settings perf card, and flushes
 * aggregates to POST /v1/telemetry via sendBeacon.
 *
 * Signals collected:
 *   startup   — nav timing (ttfb, domContentLoaded, loadComplete), FCP, LCP
 *   api       — per-endpoint latency + failures (recorded by lib/api.ts)
 *   mark      — app milestones ('first-feed-items', 'feed-ready', …)
 *   error     — window error / unhandledrejection counts
 *   media     — image variant load failures (recorded by components/media.tsx)
 *   memory    — performance.memory snapshot at flush time (Chromium only)
 */

export interface TelEvent {
  type: 'api' | 'startup' | 'mark' | 'error' | 'media' | 'memory';
  name: string;
  ms?: number;
  ok?: boolean;
  ts?: number;
}

const KEY = 'oi-metrics-v1';
const FLUSH_MS = 30_000;
const BUFFER_MAX = 200;
const LOCAL_MAX = 400; // ring of recent events kept for the settings card

class Metrics {
  private buf: TelEvent[] = [];
  private local: TelEvent[] = [];
  private t0 = 0;
  private installed = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private errors = 0;

  install() {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    this.t0 = performance.now();
    this.loadLocal();

    // Navigation timing — ttfb / dcl / load, emitted once when available.
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    const emitNav = () => {
      if (nav) {
        this.push({ type: 'startup', name: 'ttfb', ms: Math.round(nav.responseStart) });
        this.push({ type: 'startup', name: 'dom-content-loaded', ms: Math.round(nav.domContentLoadedEventEnd) });
        this.push({ type: 'startup', name: 'load-complete', ms: Math.round(nav.loadEventEnd) });
      }
    };
    if (document.readyState === 'complete') emitNav();
    else window.addEventListener('load', () => setTimeout(emitNav, 0), { once: true });

    // Paint entries — FCP + LCP via PerformanceObserver (guarded for Safari).
    try {
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          if (e.entryType === 'paint' && e.name === 'first-contentful-paint') {
            this.push({ type: 'startup', name: 'first-contentful-paint', ms: Math.round(e.startTime) });
          }
          if (e.entryType === 'largest-contentful-paint') {
            this.push({ type: 'startup', name: 'largest-contentful-paint', ms: Math.round(e.startTime) });
          }
        }
      });
      po.observe({ type: 'paint', buffered: true });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch { /* observer types unsupported — skip silently */ }

    window.addEventListener('error', () => { this.errors += 1; this.push({ type: 'error', name: 'window-error', ok: false }); });
    window.addEventListener('unhandledrejection', () => { this.errors += 1; this.push({ type: 'error', name: 'unhandled-rejection', ok: false }); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.flush(); });
    window.addEventListener('pagehide', () => this.flush());

    this.timer = setInterval(() => this.flush(), FLUSH_MS);
  }

  /** Milliseconds since metrics install — used for app milestone marks. */
  now() { return performance.now() - this.t0; }

  mark(name: string, ms?: number) {
    this.push({ type: 'mark', name, ms: Math.round(ms ?? this.now()) });
  }

  api(name: string, ms: number, ok: boolean) {
    this.push({ type: 'api', name, ms: Math.round(ms), ok });
  }

  media(name: string, ms: number | undefined, ok: boolean) {
    this.push({ type: 'media', name, ms: ms === undefined ? undefined : Math.round(ms), ok });
  }

  /** Recent locally-observed events — powers the Settings perf card. */
  recent(): TelEvent[] { return this.local; }

  /** Local summary for the settings card — no server round-trip. */
  summary() {
    const byName = new Map<string, { n: number; ms: number[]; err: number }>();
    for (const e of this.local) {
      const k = `${e.type}:${e.name}`;
      const a = byName.get(k) ?? { n: 0, ms: [], err: 0 };
      a.n += 1;
      if (e.ms !== undefined) a.ms.push(e.ms);
      if (e.ok === false) a.err += 1;
      byName.set(k, a);
    }
    return [...byName.entries()].map(([k, a]) => {
      const sorted = a.ms.sort((x, y) => x - y);
      return {
        key: k,
        count: a.n,
        errors: a.err,
        p50: sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : null,
        p95: sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : null,
      };
    }).sort((x, y) => y.count - x.count);
  }

  private push(e: TelEvent) {
    e.ts = Date.now();
    this.buf.push(e);
    if (this.buf.length > BUFFER_MAX) this.buf.shift();
    this.local.push(e);
    if (this.local.length > LOCAL_MAX) this.local.splice(0, this.local.length - LOCAL_MAX);
    this.saveLocalSoon();
  }

  private saveT: ReturnType<typeof setTimeout> | null = null;
  private saveLocalSoon() {
    if (this.saveT) return;
    this.saveT = setTimeout(() => {
      this.saveT = null;
      try { localStorage.setItem(KEY, JSON.stringify(this.local.slice(-LOCAL_MAX))); } catch { /* quota */ }
    }, 2000);
  }

  private loadLocal() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) this.local = JSON.parse(raw) as TelEvent[];
    } catch { /* corrupted — start fresh */ }
  }

  private flush() {
    if (!this.buf.length) return;
    const batch = this.buf.splice(0, this.buf.length);

    // Memory pressure snapshot piggybacks on the flush (Chromium only).
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    if (mem && mem.jsHeapSizeLimit) {
      batch.push({ type: 'memory', name: 'js-heap-pct', ms: Math.round((mem.usedJSHeapSize / mem.jsHeapSizeLimit) * 100) });
    }

    const body = JSON.stringify({ platform: 'web', events: batch });
    try {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon?.('/api/v1/telemetry', blob)) return;
    } catch { /* fall through to fetch */ }
    fetch('/api/v1/telemetry', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body, keepalive: true,
    }).catch(() => { /* telemetry must never break the app */ });
  }
}

export const metrics = new Metrics();
