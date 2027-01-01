'use client';

import { useNetwork } from '../lib/net';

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
