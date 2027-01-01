'use client';

import { useNetwork } from '../lib/net';
import { usePerf, type PerfMode } from '../lib/perf';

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
