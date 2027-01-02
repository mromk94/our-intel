'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, EmptyState, FilterChip, SkeletonCard } from '@our-intel/ui';
import { api } from '../../../lib/api';
import { ScreenStub } from '../../../components/screen-stub';
import { ISearch } from '../../../components/icons';

import { ListingTile, type Category, type ListingCard } from './shared';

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
