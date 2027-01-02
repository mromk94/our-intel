'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';
import { ISearch } from '../../../components/icons';

export interface Category { key: string; label: string; blurb: string }
export interface ListingCard {
  id: string; agentId: string; category: string; tagline: string;
  icon?: string | null; version: string;
  installCount: number; ratingAvg: number; ratingCount: number;
  publishedAt?: string | null;
  agent: { id: string; name: string; provider: string; agentType: string; status: string };
  developer: { id: string; displayName: string; verified: boolean };
}

export const CAT_LABEL: Record<string, string> = {};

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

/** The agent marketplace — discover, inspect, install. */
export default function MarketplacePage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [items, setItems] = useState<ListingCard[] | null>(null);
  const [total, setTotal] = useState(0);
  const [category, setCategory] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'newest' | 'rating' | 'installs'>('newest');

  useEffect(() => {
    void api.get<Category[]>('/v1/marketplace/categories').then((r) => {
      if (r.ok && r.data) setCategories(r.data);
    });
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (q.trim()) params.set('q', q.trim());
    params.set('sort', sort);
    const r = await api.get<{ items: ListingCard[]; total: number }>(`/v1/marketplace/agents?${params}`);
    if (r.ok && r.data) { setItems(r.data.items); setTotal(r.data.total); }
  }, [category, q, sort]);
  useEffect(() => { void load(); }, [load]);

  const catBlurb = useMemo(
    () => categories.find((c) => c.key === category)?.blurb,
    [categories, category],
  );

  return (
    <ScreenStub
      title="Agent Marketplace"
      purpose="Specialized AI agents built by the community — inspect what they need, then connect."
      actions={
        <Link href="/marketplace/manage" style={{ textDecoration: 'none' }}>
          <Button size="sm" variant="secondary">Publish an agent</Button>
        </Link>
      }
    >
      <div className="oi-row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 'var(--oi-space-3)' }}>
        <FilterChip active={!category} onClick={() => setCategory(null)}>All</FilterChip>
        {categories.map((c) => (
          <FilterChip key={c.key} active={category === c.key} onClick={() => setCategory(c.key)}>
            {c.label}
          </FilterChip>
        ))}
      </div>
      {catBlurb && <p className="oi-caption" style={{ marginTop: 0 }}>{catBlurb}</p>}

      <div className="oi-row" style={{ marginBottom: 'var(--oi-space-4)' }}>
        <div style={{ position: 'relative', flex: 1, maxWidth: 420 }}>
          <input
            className="oi-input"
            placeholder="Search agents, developers…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            style={{ paddingLeft: 34 }}
          />
          <span style={{ position: 'absolute', left: 11, top: '50%', transform: 'translateY(-50%)', color: 'var(--oi-text-tertiary)' }}>
            <ISearch size={15} />
          </span>
        </div>
        <select
          className="oi-input"
          style={{ width: 'auto' }}
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
          aria-label="Sort"
        >
          <option value="newest">Newest</option>
          <option value="rating">Top rated</option>
          <option value="installs">Most installed</option>
        </select>
      </div>

      {!items && <SkeletonCard />}
      {items && items.length === 0 && (
        <EmptyState
          title="No agents found"
          body={q ? 'Try a different search or category.' : 'No published agents in this category yet — check back soon.'}
        />
      )}

      {items && items.length > 0 && (
        <>
          <div style={{
            display: 'grid', gap: 'var(--oi-space-3)',
            gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))',
          }}>
            {items.map((l) => <ListingTile key={l.id} l={l} />)}
          </div>
          <p className="oi-caption" style={{ marginTop: 'var(--oi-space-3)' }}>{total} agent{total === 1 ? '' : 's'}</p>
        </>
      )}
    </ScreenStub>
  );
}
