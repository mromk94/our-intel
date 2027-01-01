'use client';

import { useState } from 'react';
import { useNetwork } from '../lib/net';
import { usePerf, type PerfMode } from '../lib/perf';
import { metrics } from '../lib/metrics';

/**
 * Data Saver toggle (Prompt 09 §7) — manual low-data mode. Persisted,
 * respected by the feed, media galleries and the API timeout budget.
 */
export function DataSaverRow() {
  const { dataSaver, constrained, setDataSaver } = useNetwork();
  return (
    <div className="oi-saver">
      <div className="oi-stack" style={{ gap: 2 }}>
        <span className="oi-card-title">Data Saver</span>
        <span className="oi-caption">
          Smaller images, less background loading{constrained && !dataSaver ? ' · on automatically — connection is weak' : ''}
        </span>
      </div>
      <button
        className="oi-saver__switch"
        role="switch"
        aria-checked={dataSaver}
        aria-label="Data Saver"
        onClick={() => setDataSaver(!dataSaver)}
      />
    </div>
  );
}

/**
 * Performance mode picker (Prompt 10) — Auto / High / Balanced / Lite.
 * Shows what the device assessment detected so the choice is informed.
 */
export function PerfModeCard() {
  const { mode, profile, caps, setMode } = usePerf();
  const modes: { key: PerfMode; label: string; hint: string }[] = [
    { key: 'auto', label: 'Auto', hint: 'Match your device' },
    { key: 'full', label: 'High quality', hint: 'Glass, motion, rich media' },
    { key: 'balanced', label: 'Balanced', hint: 'Lighter visuals' },
    { key: 'lite', label: 'Lite', hint: 'Fastest — solid surfaces, minimal motion' },
  ];
  const capsLine = caps
    ? [
        caps.memoryGB != null ? `${caps.memoryGB}GB memory` : null,
        `${caps.cores} cores`,
        caps.hwAccel ? 'GPU ok' : 'no hardware GPU',
        caps.reduceMotion ? 'reduced motion' : null,
      ].filter(Boolean).join(' · ')
    : null;
  return (
    <div className="oi-saver" style={{ alignItems: 'flex-start', flexDirection: 'column' }}>
      <div className="oi-stack" style={{ gap: 2 }}>
        <span className="oi-card-title">Performance</span>
        <span className="oi-caption">
          Currently {mode === 'auto' ? `Auto — using ${profile}` : profile}
          {capsLine ? ` · detected: ${capsLine}` : ''}
        </span>
      </div>
      <div className="oi-perfmodes" role="radiogroup" aria-label="Performance mode">
        {modes.map((m) => (
          <button
            key={m.key}
            className={`oi-perfmode${mode === m.key ? ' oi-perfmode--on' : ''}`}
            role="radio"
            aria-checked={mode === m.key}
            title={m.hint}
            onClick={() => setMode(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {mode === 'lite' && (
        <span className="oi-caption">
          Some effects are turned off — maps still work, just simpler. You can switch back any time.
        </span>
      )}
    </div>
  );
}

/**
 * Diagnostics card (Prompt 12 §7) — locally-observed performance summary:
 * startup milestones, per-endpoint API p50/p95, and error counts. Data comes
 * from the metrics ring buffer; nothing extra is fetched to render this.
 */
export function PerfStatsCard() {
  const [open, setOpen] = useState(false);
  const [tick, setTick] = useState(0);
  const rows = open ? metrics.summary() : [];
  const marks = rows.filter((r) => r.key.startsWith('startup:') || r.key.startsWith('mark:'));
  const apis = rows.filter((r) => r.key.startsWith('api:')).slice(0, 8);
  const errs = rows.filter((r) => r.key.startsWith('error:'));
  const fmt = (ms: number | null) => (ms == null ? '—' : ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`);

  return (
    <div className="oi-saver" style={{ alignItems: 'flex-start', flexDirection: 'column' }}>
      <button
        className="oi-row"
        style={{ justifyContent: 'space-between', width: '100%', background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left' }}
        onClick={() => { setOpen((v) => !v); setTick((t) => t + 1); }}
        aria-expanded={open}
      >
        <div className="oi-stack" style={{ gap: 2 }}>
          <span className="oi-card-title">Diagnostics</span>
          <span className="oi-caption">Speed and reliability measured on this device</span>
        </div>
        <span aria-hidden style={{ color: 'var(--oi-text-tertiary)' }}>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="oi-stack" style={{ gap: 6, width: '100%' }} key={tick}>
          {marks.length > 0 && (
            <>
              <span className="oi-caption" style={{ fontWeight: 600 }}>Startup</span>
              {marks.map((r) => (
                <div key={r.key} className="oi-row" style={{ justifyContent: 'space-between' }}>
                  <span className="oi-caption">{r.key.split(':')[1]}</span>
                  <span className="oi-caption">{fmt(r.p50)}</span>
                </div>
              ))}
            </>
          )}
          {apis.length > 0 && (
            <>
              <span className="oi-caption" style={{ fontWeight: 600 }}>API (p50 · p95 · errors)</span>
              {apis.map((r) => (
                <div key={r.key} className="oi-row" style={{ justifyContent: 'space-between', gap: 8 }}>
                  <span className="oi-caption" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {r.key.slice(4)}
                  </span>
                  <span className="oi-caption" style={{ flex: 'none' }}>
                    {fmt(r.p50)} · {fmt(r.p95)}{r.errors ? ` · ${r.errors} err` : ''}
                  </span>
                </div>
              ))}
            </>
          )}
          {errs.length > 0 && (
            <span className="oi-caption">
              {errs.reduce((n, r) => n + r.count, 0)} runtime error{errs.reduce((n, r) => n + r.count, 0) === 1 ? '' : 's'} recorded
            </span>
          )}
          {rows.length === 0 && (
            <span className="oi-caption">Nothing measured yet — use the app a little, then check back.</span>
          )}
        </div>
      )}
    </div>
  );
}
