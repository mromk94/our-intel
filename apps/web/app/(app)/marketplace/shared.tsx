'use client';

import Link from 'next/link';

export interface Category { key: string; label: string; blurb: string }
export interface ListingCard {
  id: string; agentId: string; category: string; tagline: string;
  icon?: string | null; version: string;
  installCount: number; ratingAvg: number; ratingCount: number;
  publishedAt?: string | null;
  agent: { id: string; name: string; provider: string; agentType: string; status: string };
  developer: { id: string; displayName: string; verified: boolean };
}

export function Stars({ avg, count }: { avg: number; count: number }) {
  if (!count) return <span className="oi-caption">No ratings yet</span>;
  return (
    <span className="oi-caption" title={`${avg.toFixed(1)} from ${count} reviews`}>
      <span aria-hidden="true" style={{ color: 'var(--oi-warn, #d9a441)', letterSpacing: 1 }}>
        {'★'.repeat(Math.round(avg))}{'☆'.repeat(5 - Math.round(avg))}
      </span>
      {' '}{avg.toFixed(1)} ({count})
    </span>
  );
}

export function ListingTile({ l }: { l: ListingCard }) {
  return (
    <Link
      href={`/marketplace/${l.id}`}
      className="oi-card"
      style={{ display: 'block', textDecoration: 'none', color: 'inherit' }}
    >
      <div className="oi-row" style={{ gap: 'var(--oi-space-3)', alignItems: 'flex-start' }}>
        <span aria-hidden="true" style={{
          flex: 'none', width: 44, height: 44, borderRadius: 'var(--oi-radius-md)',
          display: 'grid', placeItems: 'center', fontSize: 20, fontWeight: 700,
          color: 'var(--oi-accent-primary)', background: 'var(--oi-bg-accent-subtle)',
        }}>
          {l.icon ?? l.agent.name.slice(0, 1).toUpperCase()}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span className="oi-card-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {l.agent.name}
            <span className="oi-badge" style={{ fontSize: 10 }}>v{l.version}</span>
          </span>
          <span className="oi-caption" style={{ display: 'block', marginTop: 2 }}>
            {l.tagline}
          </span>
        </span>
      </div>
      <div className="oi-row" style={{ marginTop: 'var(--oi-space-3)', justifyContent: 'space-between' }}>
        <Stars avg={l.ratingAvg} count={l.ratingCount} />
        <span className="oi-caption">
          {l.developer.displayName}{l.developer.verified ? ' ✓' : ''} · {l.installCount} install{l.installCount === 1 ? '' : 's'}
        </span>
      </div>
    </Link>
  );
}
