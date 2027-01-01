'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, FilterChip, IconButton, IntelCard } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../components/screen-stub';
import { api, getToken } from '../../lib/api';
import { onEvent } from '../../lib/realtime';

interface FeedCard {
  id: string;
  publicRef: string;
  reportType: string;
  title?: string;
  description: string;
  verificationStatus: VerificationStatus;
  incidentStatus?: IncidentStatus;
  lifecycle: string;
  publishedAt?: string;
  createdAt: string;
  anonymousDisplay?: boolean;
  category?: { key: string; label: string };
  country?: { iso2: string; name: string };
  adminArea?: { name: string };
  locality?: { name: string };
  author?: { id: string; handle: string; profile?: { displayName?: string; avatarUrl?: string; isVerified?: boolean } } | null;
  media?: { kind: string; url: string; thumbnailUrl?: string }[];
  stats: {
    confirmations: number; comments: number; updates: number;
    reposts: number; reactions: number;
    reactionsByKind?: Record<string, number>;
  };
  viewer?: { reactions: string[]; reposted: boolean; bookmarked: boolean };
}

const SEGMENTS = [
  { key: 'for-you', label: 'For You', path: '/v1/feed/for-you' },
  { key: 'following', label: 'Following', path: '/v1/feed/following' },
  { key: 'global', label: 'Global', path: '/v1/feed/global' },
] as const;

function relTime(iso?: string) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * Home feed — For You (ranked) / Following / Global, chronological sort
 * toggle, cursor pagination, refresh, and optimistic interaction handling
 * with rollback on failure.
 */
export default function HomePage() {
  const router = useRouter();
  const [segment, setSegment] = useState<(typeof SEGMENTS)[number]['key']>('for-you');
  const [sort, setSort] = useState<'ranked' | 'new'>('ranked');
  const [items, setItems] = useState<FeedCard[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [newReports, setNewReports] = useState(0);
  const loadingRef = useRef(false);

  useEffect(() => setSignedIn(!!getToken()), []);

  // Realtime — feed namespace announces newly-published reports.
  useEffect(() => onEvent('feed', 'intel.report.published', () => {
    setNewReports((n) => n + 1);
  }), []);

  const load = useCallback(async (seg: string, reset: boolean, cur?: string | null) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    if (reset) setRefreshing(true); else setLoading(true);
    setError(null);
    const def = SEGMENTS.find((s) => s.key === seg)!;
    const params = new URLSearchParams();
    if (cur) params.set('cursor', cur);
    if (sort === 'new') params.set('sort', 'new');
    const res = await api.get<{ items: FeedCard[]; meta?: { nextCursor?: string | null } }>(
      `${def.path}?${params}`,
    );
    loadingRef.current = false;
    setLoading(false);
    setRefreshing(false);
    if (!res.ok) {
      setError(res.error ?? 'Feed failed to load');
      return;
    }
    const next = res.data?.items ?? [];
    setCursor(res.data?.meta?.nextCursor ?? null);
    setItems((prev) => {
      const merged = reset ? next : [...prev, ...next];
      // Dedup by id — reposts can re-surface a report already in the list.
      const seen = new Set<string>();
      return merged.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    });
  }, [sort]);

  useEffect(() => {
    setItems([]);
    setCursor(null);
    void load(segment, true);
  }, [segment, sort, load]);

  /** Optimistic interaction — flip locally, call API, roll back on failure. */
  const act = useCallback(async (id: string, action: 'react' | 'bookmark' | 'repost' | 'confirm') => {
    const snapshot = items;
    const patch = (fn: (c: FeedCard) => FeedCard) =>
      setItems((prev) => prev.map((c) => (c.id === id ? fn(c) : c)));

    if (action === 'react') {
      const active = items.find((c) => c.id === id)?.viewer?.reactions.includes('UPVOTE');
      patch((c) => ({
        ...c,
        stats: { ...c.stats, reactions: c.stats.reactions + (active ? -1 : 1) },
        viewer: { reposted: false, bookmarked: false, ...c.viewer,
          reactions: active ? [] : ['UPVOTE'] },
      }));
      const r = active
        ? await api.del(`/v1/intel/${id}/reactions/UPVOTE`)
        : await api.put(`/v1/intel/${id}/reactions/UPVOTE`);
      if (!r.ok) setItems(snapshot);
    } else if (action === 'bookmark' || action === 'repost') {
      const key = action === 'bookmark' ? 'bookmarked' : 'reposted';
      const was = items.find((c) => c.id === id)?.viewer?.[key];
      patch((c) => ({
        ...c,
        stats: { ...c.stats, reposts: action === 'repost' ? c.stats.reposts + (was ? -1 : 1) : c.stats.reposts },
        viewer: { reactions: [], reposted: false, bookmarked: false, ...c.viewer, [key]: !was },
      }));
      const r = was ? await api.del(`/v1/intel/${id}/${action}`) : await api.post(`/v1/intel/${id}/${action}`);
      if (!r.ok) setItems(snapshot);
    } else {
      const r = await api.post(`/v1/verification/reports/${id}/confirm`);
      if (r.ok) {
        patch((c) => ({ ...c, stats: { ...c.stats, confirmations: c.stats.confirmations + 1 } }));
      }
    }
  }, [items]);

  return (
    <ScreenStub
      title="Home"
      purpose="Your intelligence feed — for you, following, and global reports."
      actions={
        <>
          <IconButton label="Search" onClick={() => router.push('/search')}>🔎</IconButton>
          <IconButton label="Refresh" onClick={() => void load(segment, true)}>↻</IconButton>
          <IconButton label="Notifications" onClick={() => router.push('/notifications')}>🔔</IconButton>
        </>
      }
    >
      <div className="oi-row" style={{ justifyContent: 'space-between' }}>
        <div className="oi-row">
          {SEGMENTS.map((s) => (
            <FilterChip key={s.key} active={segment === s.key} onClick={() => setSegment(s.key)}>
              {s.label}
            </FilterChip>
          ))}
        </div>
        <button
          className="oi-caption"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
          onClick={() => setSort(sort === 'ranked' ? 'new' : 'ranked')}
          title="Toggle chronological sorting"
        >
          {sort === 'ranked' ? '⇅ Ranked' : '⇅ Latest'}
        </button>
      </div>

      {newReports > 0 && (
        <button
          className="oi-caption oi-fab--enter"
          style={{
            position: 'fixed', top: 68, left: '50%', translate: '-50% 0',
            zIndex: 'var(--oi-z-nav)',
            border: '1px solid rgba(57,167,255,0.4)',
            background: 'linear-gradient(135deg, var(--oi-accent-primary), var(--oi-accent-primary-active))',
            color: '#fff', cursor: 'pointer', borderRadius: 999, padding: '8px 16px',
            boxShadow: '0 4px 20px rgba(57,167,255,0.35), var(--oi-shadow-3)',
          }}
          onClick={() => { setNewReports(0); void load(segment, true); }}
        >
          {newReports} new report{newReports === 1 ? '' : 's'} — refresh
        </button>
      )}

      {error && (
        <EmptyState icon="⚠" title="Feed unavailable" body={error}
          action={{ label: 'Retry', onPress: () => void load(segment, true) }} />
      )}
      {refreshing && <p className="oi-caption">Refreshing…</p>}

      {!error && !refreshing && items.length === 0 && !loading && (
        <EmptyState
          icon={segment === 'following' ? '👥' : '📡'}
          title={segment === 'following' ? 'No reports from people you follow' : 'No reports yet'}
          body={segment === 'following'
            ? 'Follow correspondents and locations to build your feed.'
            : 'Fresh intelligence will appear here.'}
          action={{ label: 'Browse global feed', onPress: () => setSegment('global') }}
        />
      )}

      <div className="oi-stack oi-stagger" style={{ gap: 'var(--oi-space-5)' }}>
        {items.map((c) => (
          <div key={c.id}>
            <IntelCard
              intel={{
                id: c.id,
                countryCode: c.country?.iso2 ?? 'UN',
                country: c.country?.name ?? 'Unknown',
                region: c.adminArea?.name,
                locality: c.locality?.name,
                category: c.category
                  ? { key: c.category.key as CategoryKey, label: c.category.label }
                  : undefined,
                author: c.author
                  ? {
                      username: c.author.handle,
                      displayName: c.author.profile?.displayName,
                      avatarUrl: c.author.profile?.avatarUrl,
                    }
                  : null,
                relativeTime: relTime(c.publishedAt ?? c.createdAt),
                title: c.title,
                description: c.description,
                verificationStatus: c.verificationStatus,
                incidentStatus: c.incidentStatus,
                stats: {
                  confirmations: c.stats.confirmations,
                  updates: c.stats.updates,
                  comments: c.stats.comments,
                  reactions: c.stats.reactions,
                },
                media: c.media?.[0] ? (
                  <img
                    src={c.media[0].thumbnailUrl ?? c.media[0].url}
                    alt="" loading="lazy"
                    style={{ width: '100%', borderRadius: 'var(--oi-radius-md)', maxHeight: 220, objectFit: 'cover' }}
                  />
                ) : undefined,
              }}
              onPress={(id) => router.push(`/intel/${id}`)}
            />
            <div className="oi-row" style={{ gap: 'var(--oi-space-3)', marginTop: 4 }}>
              <ActionBtn active={c.viewer?.reactions.includes('UPVOTE')} disabled={!signedIn}
                onClick={() => void act(c.id, 'react')}>
                ▲ {c.stats.reactions > 0 ? c.stats.reactions : 'React'}
              </ActionBtn>
              <ActionBtn disabled={!signedIn} onClick={() => void act(c.id, 'confirm')}>
                ✓ Confirm
              </ActionBtn>
              <ActionBtn onClick={() => router.push(`/intel/${c.id}`)}>💬 {c.stats.comments || ''}</ActionBtn>
              <ActionBtn active={c.viewer?.reposted} disabled={!signedIn} onClick={() => void act(c.id, 'repost')}>
                ↻ {c.stats.reposts > 0 ? c.stats.reposts : 'Repost'}
              </ActionBtn>
              <ActionBtn active={c.viewer?.bookmarked} disabled={!signedIn} onClick={() => void act(c.id, 'bookmark')}>
                🔖
              </ActionBtn>
            </div>
          </div>
        ))}
      </div>

      {cursor && (
        <div style={{ textAlign: 'center', padding: 'var(--oi-space-5)' }}>
          <Button variant="secondary" loading={loading} onClick={() => void load(segment, false, cursor)}>
            Load more
          </Button>
        </div>
      )}
    </ScreenStub>
  );
}

function ActionBtn({
  children, active, disabled, onClick,
}: {
  children: React.ReactNode; active?: boolean; disabled?: boolean; onClick?: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="oi-caption"
      style={{
        background: 'none', border: 'none', cursor: disabled ? 'default' : 'pointer',
        color: active ? 'var(--oi-accent-primary)' : 'var(--oi-text-secondary)',
        padding: '4px 6px', opacity: disabled ? 0.5 : 1,
      }}
    >
      {children}
    </button>
  );
}
