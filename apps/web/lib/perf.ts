'use client';

/**
 * Device capability assessment + adaptive performance profiles (Prompt 10).
 *
 * Detects real hardware signals — never device brand — and classifies
 * into FULL / BALANCED / LITE. The profile lands on <html data-perf>
 * so the heavy lifting is CSS (glass blur radii, motion durations,
 * shadows) with JS-visible flags for maps, media and prefetching.
 * Users override via Settings; 'auto' is the default and never forces
 * a weaker experience than the device can handle.
 */

export type PerfProfile = 'full' | 'balanced' | 'lite';
export type PerfMode = 'auto' | PerfProfile;

export interface DeviceCaps {
  /** GB, coarse (Chrome buckets to 0.25/0.5/1/2/4/8); null where unknown. */
  memoryGB: number | null;
  cores: number;
  dpr: number;
  screenPx: number;
  gpu: string | null;
  hwAccel: boolean;
  platform: string;
  storageGB: number | null;
  reduceMotion: boolean;
}

export interface PerfState {
  mode: PerfMode;
  profile: PerfProfile;
  caps: DeviceCaps | null;
}

const MODE_KEY = 'oi-perf-mode';
const LOW_GPU = /swiftshader|llvmpipe|software|mali-4|mali-t[0-9]|adreno\s?[1-4][0-9]{2}|powervr sgx|vivante/i;

function detectCaps(): DeviceCaps {
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    storage?: { estimate?: () => Promise<{ quota?: number; usage?: number }> };
  };
  const caps: DeviceCaps = {
    memoryGB: nav.deviceMemory ?? null,
    cores: nav.hardwareConcurrency ?? 4,
    dpr: window.devicePixelRatio || 1,
    screenPx: Math.round(window.screen.width * window.screen.height * (window.devicePixelRatio || 1)),
    gpu: null,
    hwAccel: false,
    platform: nav.platform ?? 'unknown',
    storageGB: null,
    reduceMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  };

  // GPU probe — one throwaway context, disposed immediately.
  try {
    const canvas = document.createElement('canvas');
    const gl = (canvas.getContext('webgl') ?? canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (gl) {
      caps.hwAccel = true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      caps.gpu = ext
        ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string)
        : (gl.getParameter(gl.RENDERER) as string);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  } catch { /* no GPU info — hwAccel stays false */ }

  nav.storage?.estimate?.().then((e) => {
    if (e.quota) {
      caps.storageGB = Math.round((e.quota / 1e9) * 10) / 10;
      perf._refresh();
    }
  }).catch(() => undefined);

  return caps;
}

/** Score signals → auto profile. ≥4 lite, ≥2 balanced, else full. */
function classify(c: DeviceCaps): PerfProfile {
  let score = 0;
  if (c.memoryGB !== null) score += c.memoryGB <= 2 ? 3 : c.memoryGB <= 4 ? 1 : 0;
  if (c.cores <= 4) score += 2; else if (c.cores <= 6) score += 1;
  if (!c.hwAccel) score += 4;
  if (c.gpu && LOW_GPU.test(c.gpu)) score += 3;
  // Big raster on a weak GPU is worse than either alone.
  if (c.screenPx > 4_000_000 && c.gpu && LOW_GPU.test(c.gpu)) score += 1;
  if (c.reduceMotion) score += 2;
  return score >= 4 ? 'lite' : score >= 2 ? 'balanced' : 'full';
}

class PerfMonitor {
  private mode: PerfMode = 'auto';
  private detected: PerfProfile = 'full';
  private caps: DeviceCaps | null = null;
  private installed = false;
  private listeners = new Set<() => void>();
  private snapshot: PerfState = { mode: 'auto', profile: 'full', caps: null };

  get state(): PerfState { return this.snapshot; }

  get profile(): PerfProfile { return this.snapshot.profile; }
  get isLite(): boolean { return this.snapshot.profile === 'lite'; }
  /** Feed/gallery hint — lite prefers thumbnails everywhere. */
  get lowMedia(): boolean { return this.snapshot.profile !== 'full'; }
  /** Map hint — lite strips decorative layers + transitions. */
  get mapLite(): boolean { return this.snapshot.profile === 'lite'; }

  install() {
    if (this.installed || typeof window === 'undefined') return;
    this.installed = true;
    try {
      const saved = localStorage.getItem(MODE_KEY);
      if (saved === 'auto' || saved === 'full' || saved === 'balanced' || saved === 'lite') {
        this.mode = saved;
      }
    } catch { /* ignore */ }
    this.caps = detectCaps();
    this.detected = classify(this.caps);
    this._refresh();
  }

  _refresh() {
    const profile = this.mode === 'auto' ? this.detected : this.mode;
    this.snapshot = { mode: this.mode, profile, caps: this.caps };
    if (typeof document !== 'undefined') {
      document.documentElement.dataset.perf = profile;
      document.documentElement.dataset.perfMode = this.mode;
    }
    for (const fn of this.listeners) fn();
  }

  setMode(mode: PerfMode) {
    this.mode = mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignore */ }
    this._refresh();
  }

  /** QA hook — force a profile without touching the saved mode. */
  simulate(p: PerfProfile | null) {
    const profile = p ?? (this.mode === 'auto' ? this.detected : this.mode);
    this.snapshot = { ...this.snapshot, profile };
    if (typeof document !== 'undefined') document.documentElement.dataset.perf = profile;
    for (const fn of this.listeners) fn();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
}

export const perf = new PerfMonitor();

// ---------------------------------------------------------------------------
// React hook

import { useSyncExternalStore } from 'react';

const SERVER_SNAPSHOT: PerfState = { mode: 'auto', profile: 'full', caps: null };

export function usePerf(): PerfState & { setMode: (m: PerfMode) => void } {
  perf.install();
  const s = useSyncExternalStore(
    (fn) => perf.subscribe(fn),
    () => perf.state,
    () => SERVER_SNAPSHOT,
  );
  return { ...s, setMode: (m) => perf.setMode(m) };
}
