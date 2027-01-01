'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, EmptyState, IconButton, IntelCard, SkeletonCard } from '@our-intel/ui';
import type { IntelCardVariant } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../components/screen-stub';
import { Brand } from '../../components/logo';
import { VariantImg } from '../../components/media';
import {
  IAlert, IAround, IArrowUp, IBell, IBookmark, ICheck, ICheckCircle, IChevronRight, IGlobe,
  IInbox, IMessages, IMore, IPeople, IPin, IRefresh, IRepost, ISearch,
  ISort, IUpvote,
} from '../../components/icons';
import { Menu } from '../../components/menu';
import { ReportDialog } from '../../components/report-dialog';
import Link from 'next/link';
import { Hint, IllusCards, LoadingNote, Tour } from '../../components/plain-ux';
import { api, getToken } from '../../lib/api';
import { say } from '../../lib/delight';
import { markExplored } from '../../lib/learn';
import { friendlyError } from '../../lib/plain';
import { onEvent } from '../../lib/realtime';
import { useNetwork } from '../../lib/net';
import { usePerf } from '../../lib/perf';
import { cacheSet, cacheGet, cacheAge, cacheKeys } from '../../lib/offline';
import { metrics } from '../../lib/metrics';
import { getPrefs, usePrefs } from '../../lib/prefs';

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
  media?: { kind: string; url: string; thumbnailUrl?: string; renditions?: { label: string; url: string; width: number; height: number; format?: string }[] }[];
  stats: {
    confirmations: number; comments: number; updates: number;
    reposts: number; reactions: number;
    reactionsByKind?: Record<string, number>;
  };
  viewer?: { reactions: string[]; reposted: boolean; bookmarked: boolean };
}

interface TrendItem { topic: string; reports: number; confirmations: number; freshReports: number; categoryId: string | null; countryId: string | null; areaId: string | null }
interface PulseChild { type: string; id: string; name: string; iso2?: string; reports: number }
interface Me { handle: string; profile?: { displayName?: string; avatarUrl?: string } }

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

function flagEmoji(iso2?: string) {
  if (!iso2 || iso2.length !== 2) return '🏳️';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

/** Content-driven layout variant — hierarchy follows the intelligence, not decoration. */
function cardVariant(c: FeedCard): IntelCardVariant {
  const media = (c.media ?? []).filter((m) => m.kind === 'IMAGE' || m.kind === 'VIDEO');
  const fresh = c.publishedAt ? Date.now() - new Date(c.publishedAt).getTime() < 30 * 60_000 : false;
  if (c.incidentStatus === 'ACTIVE' || c.incidentStatus === 'DEVELOPING') {
    return (c.stats.updates ?? 0) >= 2 ? 'incident' : 'developing';
  }
  if (fresh && c.stats.confirmations >= 3) return 'breaking';
  if (media.length >= 2) return 'media-rich';
  if (media.length === 0 && c.description.length < 200 && !c.title) return 'compact';
  return 'standard';
}

/** Persisted feed state — survives back/forward navigation for 10 min. */
const FEED_CACHE_MS = 10 * 60_000;
function feedCacheKey(seg: string, sort: string) { return `oi-feed:${seg}:${sort}`; }

/**
 * Home feed — premium intelligence environment. Sticky glass header with
 * brand + geo scope + search + notifications + avatar; animated segmented
 * selector (For You / Following / Global); discovery strip from real
 * trends + pulse data; variant-driven Intel cards; infinite scroll;
 * floating new-reports pill + jump-to-latest; feed state preserved across
 * navigation via sessionStorage.
 */
export default function HomePage() {
  const router = useRouter();
  // Server-safe defaults — reading getPrefs() in an initializer diverges
  // SSR/client (localStorage doesn't exist on the server). The post-mount
  // effect below applies stored prefs; user choices win via prefsTouched.
  const [segment, setSegmentRaw] = useState<(typeof SEGMENTS)[number]['key']>('for-you');
  const [sort, setSortRaw] = useState<'ranked' | 'new'>('ranked');
  const setSegment = useCallback((s: (typeof SEGMENTS)[number]['key']) => { prefsTouched.current = true; setSegmentRaw(s); }, []);
  const setSort = useCallback((s: 'ranked' | 'new') => { prefsTouched.current = true; setSortRaw(s); }, []);
  const prefs = usePrefs();
  const prefsTouched = useRef(false);
  const prefsApplied = useRef(false);
  const [items, setItems] = useState<FeedCard[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [newReports, setNewReports] = useState(0);
  const [scrolled, setScrolled] = useState(false);
  const [me, setMe] = useState<Me | null>(null);
  const [trends, setTrends] = useState<TrendItem[]>([]);
  const [areas, setAreas] = useState<PulseChild[]>([]);
  const [scopeLabel, setScopeLabel] = useState('Global intelligence');
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const netState = useNetwork();
  const perfState = usePerf();
  /** Constrained = weak link OR a lite device profile — same economizing. */
  const constrained = netState.constrained || perfState.profile === 'lite';
  const loadingRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const segRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [thumb, setThumb] = useState<{ x: number; w: number }>({ x: 0, w: 0 });
  const [flagId, setFlagId] = useState<string | null>(null);
  const [flagged, setFlagged] = useState(false);

  useEffect(() => {
    markExplored('feed');
    const ok = !!getToken();
    setSignedIn(ok);
    if (ok) api.get<Me>('/v1/users/me').then((r) => {
      if (r.ok && r.data) { setMe(r.data); cacheSet(cacheKeys.me, r.data); }
      else if (!r.ok) {
        const cached = cacheGet<Me>(cacheKeys.me);
        if (cached) setMe(cached.data);
      }
    });
    else {
      const cached = cacheGet<Me>(cacheKeys.me);
      if (cached) setMe(cached.data);
    }
  }, []);

  // Server-side prefs land after mount — apply them only if the user hasn't
  // already picked a feed/order this session (Prompt 13).
  useEffect(() => {
    if (!prefsApplied.current) {
      prefsApplied.current = true;
      if (!prefsTouched.current) {
        setSegmentRaw(prefs.feed.defaultSegment);
        setSortRaw(prefs.feed.defaultSort);
      }
    }
    document.documentElement.dataset.userMotion = prefs.interface.motion;
  }, [prefs]);

  // Realtime — feed namespace announces newly-published reports.
  useEffect(() => onEvent('feed', 'intel.report.published', () => {
    setNewReports((n) => n + 1);
  }), []);

  // Discovery strip — public trends + pulse geo drill-down (no auth needed).
  // Skipped entirely on constrained connections — it's nonessential.
  useEffect(() => {
    if (constrained) return;
    void api.get<{ items: TrendItem[] }>('/v1/trends?windowHours=24')
      .then((r) => r.ok && r.data && setTrends(r.data.items ?? []));
    void api.get<{ children: PulseChild[] }>('/v1/pulse')
      .then((r) => {
        const kids = r.data?.children ?? [];
        if (r.ok) setAreas(kids.slice(0, 6));
        if (kids[0]?.name) setScopeLabel(`Global · ${kids.length} active regions`);
      });
  }, [constrained]);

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
      // Offline path — fall back to the persistent cache and label it.
      const cached = cacheGet<{ items: FeedCard[]; cursor: string | null }>(cacheKeys.feed(seg, sort));
      if (cached && cached.data.items.length) {
        setItems(cached.data.items);
        setCursor(null); // no infinite scroll against an empty pipe
        setStaleAt(cached.savedAt);
        setError(null);
      } else {
        setError(friendlyError(res.error, "Couldn't refresh the feed. Your saved content is still here."));
      }
      return;
    }
    setStaleAt(null);
    const next = res.data?.items ?? [];
    const nextCursor = res.data?.meta?.nextCursor ?? null;
    setCursor(nextCursor);
    if (reset) cacheSet(cacheKeys.feed(seg, sort), { items: next, cursor: nextCursor });
    setItems((prev) => {
      const merged = reset ? next : [...prev, ...next];
      const seen = new Set<string>();
      return merged.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true)));
    });
  }, [sort]);

  // Feed-state restore — items + cursor + scroll position survive nav.
  // Progressive startup: any usable copy renders instantly, then fresh data
  // replaces it in the background (stale marker self-clears on success).
  useLayoutEffect(() => {
    try {
      const raw = sessionStorage.getItem(feedCacheKey(segment, sort));
      const snap = raw
        ? (JSON.parse(raw) as { at: number; items: FeedCard[]; cursor: string | null; scrollY: number })
        : null;
      if (snap && Date.now() - snap.at < FEED_CACHE_MS && snap.items.length) {
        setItems(snap.items);
        setCursor(snap.cursor);
        requestAnimationFrame(() => window.scrollTo(0, snap.scrollY));
        return;
      }
    } catch { /* fresh load */ }
    // No fresh session snapshot — paint the persistent cache (may be from a
    // previous session) while the network request runs.
    const cached = cacheGet<{ items: FeedCard[]; cursor: string | null }>(cacheKeys.feed(segment, sort));
    if (cached && cached.data.items.length) {
      setItems(cached.data.items);
      setStaleAt(cached.savedAt);
    }
    void load(segment, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segment, sort]);

  // Telemetry — first meaningful content, whether from cache or network.
  const firstItemsMarked = useRef(false);
  useEffect(() => {
    if (!firstItemsMarked.current && items.length > 0) {
      firstItemsMarked.current = true;
      metrics.mark('first-feed-items');
    }
  }, [items.length]);

  // Persist on scroll (debounced) + unmount.
  useEffect(() => {
    const save = () => {
      if (!items.length) return;
      try {
        sessionStorage.setItem(feedCacheKey(segment, sort),
          JSON.stringify({ at: Date.now(), items: items.slice(0, 60), cursor, scrollY: window.scrollY }));
      } catch { /* quota — non-fatal */ }
    };
    let t: ReturnType<typeof setTimeout>;
    const onScroll = () => {
      setScrolled(window.scrollY > 700);
      clearTimeout(t);
      t = setTimeout(save, 400);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { window.removeEventListener('scroll', onScroll); clearTimeout(t); save(); };
  }, [items, cursor, segment, sort]);

  // Infinite scroll — IntersectionObserver sentinel. When the cursor is
  // exhausted the feed *loops*: a fresh first page is pulled (picking up
  // newly published reports) and the view returns to the top. A cooldown
  // stops a static feed from refetching in a tight cycle.
  const lastLoopAt = useRef(0);
  const [looping, setLooping] = useState(false);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !items.length) return;
    const io = new IntersectionObserver((es) => {
      if (!es[0]?.isIntersecting) return;
      if (cursor) {
        void load(segment, false, cursor);
        return;
      }
      // Only loop on feeds that actually overflow the viewport — a short
      // feed keeps the sentinel visible and would refetch pointlessly.
      if (document.documentElement.scrollHeight < window.innerHeight * 1.2) return;
      if (Date.now() - lastLoopAt.current < 15_000) return;
      lastLoopAt.current = Date.now();
      setLooping(true);
      void load(segment, true).finally(() => {
        setLooping(false);
        // Instant jump — a smooth scroll would force every skipped
        // content-visibility slot to render in one pass (jank burst).
        window.scrollTo({ top: 0, behavior: 'auto' });
      });
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [cursor, load, segment, items.length]);

  // Sliding segment thumb — measure active button.
  useLayoutEffect(() => {
    const i = SEGMENTS.findIndex((s) => s.key === segment);
    const btn = segRefs.current[i];
    if (btn) setThumb({ x: btn.offsetLeft, w: btn.offsetWidth });
  }, [segment]);

  const jumpToLatest = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setNewReports(0);
    void load(segment, true);
  }, [load, segment]);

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
      title="Our Intel"
      purpose="Reports from people and places you follow."
      head={
        <div className="oi-feed-top">
          <Link href="/" aria-label="Our Intel home" style={{ textDecoration: 'none', flex: 'none' }}>
            <Brand size={24} />
          </Link>
          <span className="oi-feed-scope" title="Current scope">
            <IGlobe size={13} strokeWidth={1.8} /> {scopeLabel}
          </span>
        </div>
      }
      actions={
        <div className="oi-feed-actions">
          <IconButton label="Search" onClick={() => router.push('/search')}>
            <ISearch />
          </IconButton>
          <IconButton label="Notifications" onClick={() => router.push('/notifications')}>
            <IBell />
          </IconButton>
          <button
            className="oi-feed-avatar"
            aria-label={signedIn ? 'Your profile' : 'Sign in'}
            onClick={() => router.push(signedIn ? '/profile' : '/auth/login')}
          >
            {me?.profile?.avatarUrl
              ? <img src={me.profile.avatarUrl} alt="" />
              : (me?.profile?.displayName ?? me?.handle ?? '?').slice(0, 2).toUpperCase()}
          </button>
        </div>
      }
    >
      {/* Animated segment selector */}
      <Hint id="feed-segments" feature="feed">
        Pick a feed — For you, Following, or Global. Choose a location on the map to see reports from a specific area.
      </Hint>
      <div className="oi-row" style={{ justifyContent: 'space-between' }}>
        <div className="oi-seg" role="tablist" aria-label="Feed mode" data-tour="feed-segments">
          <span className="oi-seg__thumb" style={{ width: thumb.w, transform: `translateX(${thumb.x - 3}px)` }} aria-hidden="true" />
          {SEGMENTS.map((s, i) => (
            <button
              key={s.key}
              role="tab"
              aria-selected={segment === s.key}
              ref={(el) => { segRefs.current[i] = el; }}
              onClick={() => setSegment(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          className="oi-caption oi-press"
          style={{ background: 'none', border: 'none', cursor: 'pointer' }}
          onClick={() => setSort(sort === 'ranked' ? 'new' : 'ranked')}
          title="Toggle chronological sorting"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <ISort size={13} /> {sort === 'ranked' ? 'Ranked' : 'Latest'}
          </span>
        </button>
      </div>

      {/* Pinned shortcuts (Prompt 13 §5) — user-picked quick destinations */}
      {prefs.shortcuts.length > 0 && (
        <nav className="oi-pins" aria-label="Pinned shortcuts">
          {prefs.shortcuts.map((s) => s.href === '/around' ? (
            <Menu key={`${s.href}:${s.label}`} label={`${s.label} options`}
              trigger={<><IPin size={12} /> {s.label} <span className="oi-menu__caret"><IChevronRight size={11} /></span></>}
              items={[
                { label: 'Around You', hint: 'Explore near any place', icon: <IAround size={14} />, onSelect: () => router.push('/around') },
                { label: 'My area', hint: 'Your neighbourhood, at a glance', icon: <IPin size={14} />, onSelect: () => router.push('/around?mode=NEIGHBOURHOOD') },
              ]} />
          ) : (
            <Link key={`${s.href}:${s.label}`} href={s.href}><IPin size={12} /> {s.label}</Link>
          ))}
        </nav>
      )}

      {/* Discovery strip — trending topics + active regions (compact, optional) */}
      {(trends.length > 0 || areas.length > 0) && (
        <div className="oi-strip" aria-label="Discovery" data-tour="feed-discover">
          <span className="oi-strip__label">Discover</span>
          {areas.map((a) => (
            <button
              key={`a-${a.id}`}
              className="oi-strip__card"
              onClick={() => router.push(a.type === 'country' ? `/trends?countryId=${a.id}` : '/trends')}
            >
              <span className="oi-strip__kicker">Trending area</span>
              <span className="oi-strip__title">{flagEmoji(a.iso2)} {a.name}</span>
              <span className="oi-strip__meta">{a.reports} reports · 24h</span>
            </button>
          ))}
          {trends.slice(0, 8).map((t, i) => (
            <button
              key={`${t.topic}-${i}`}
              className="oi-strip__card oi-strip__card--accent"
              onClick={() => {
                const p = new URLSearchParams();
                if (t.areaId) p.set('adminAreaId', t.areaId);
                else if (t.countryId) p.set('countryId', t.countryId);
                if (t.categoryId) p.set('categoryId', t.categoryId);
                router.push(`/trends${p.size ? `?${p}` : ''}`);
              }}
            >
              <span className="oi-strip__kicker">Topic</span>
              <span className="oi-strip__title">{t.topic}</span>
              <span className="oi-strip__meta">
                {t.reports} reports{t.confirmations > 0 ? ` · ${t.confirmations} confirmed` : ''}
              </span>
            </button>
          ))}
        </div>
      )}

      {newReports > 0 && (
        <button
          className="oi-caption oi-fab--enter"
          style={{
            position: 'fixed', top: 'calc(76px + env(safe-area-inset-top, 0px))', left: '50%', translate: '-50% 0',
            zIndex: 'calc(var(--oi-z-sticky) - 1)',
            border: '1px solid rgba(57,167,255,0.4)',
            background: 'linear-gradient(135deg, var(--oi-accent-primary), var(--oi-accent-primary-active))',
            color: '#fff', cursor: 'pointer', borderRadius: 999, padding: '8px 16px',
            boxShadow: '0 4px 20px rgba(57,167,255,0.35), var(--oi-shadow-3)',
          }}
          onClick={jumpToLatest}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <IArrowUp size={13} strokeWidth={2} /> {newReports} new report{newReports === 1 ? '' : 's'}
          </span>
        </button>
      )}

      {scrolled && newReports === 0 && (
        <button
          className="oi-fab oi-fab--enter"
          style={{ bottom: 'var(--oi-fab-bottom)', left: '50%', translate: '-50% 0', width: 'auto', height: 40, borderRadius: 999, padding: '0 16px', fontSize: 12, fontWeight: 600 }}
          onClick={jumpToLatest}
          aria-label="Jump to latest"
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <IArrowUp size={13} strokeWidth={2} /> Latest
          </span>
        </button>
      )}

      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Feed unavailable" body={error}
          action={{ label: 'Retry', onPress: () => void load(segment, true) }} />
      )}
      {refreshing && items.length > 0 && <p className="oi-caption">Refreshing…</p>}
      {refreshing && items.length === 0 && !error && (
        <>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-5)' }} aria-hidden>
            <SkeletonCard /><SkeletonCard /><SkeletonCard />
          </div>
          <LoadingNote label={say.loadingFeed} />
        </>
      )}
      {staleAt && (
        <p className="oi-netbar__stale" role="status">
          <IInbox size={13} /> Showing saved reports from {cacheAge(staleAt)} — may be out of date.
        </p>
      )}

      {!error && !refreshing && items.length === 0 && !loading && (
        <>
          <EmptyState
            icon={segment === 'following' ? <IPeople size={30} /> : <IllusCards />}
            title={segment === 'following' ? 'No reports from people you follow' : 'No reports yet'}
            body={segment === 'following' ? say.feedFollow : say.feedFresh}
            action={{ label: 'Browse global feed', onPress: () => setSegment('global') }}
          />
          <p className="oi-caption" style={{ textAlign: 'center', marginTop: -8 }}>
            Looking for something nearby?{' '}
            <Link href="/map" style={{ color: 'var(--oi-accent-primary)' }}>Open the map</Link>
          </p>
        </>
      )}

      {/* No oi-stagger here — the entrance animation on content-visibility
          slots re-fires as each card scrolls into view (scroll jank). */}
      <div className={`oi-stack${prefs.feed.density === 'compact' ? ' oi-density-compact' : ''}`} style={{ gap: 'var(--oi-space-5)' }} data-tour="feed-cards">
        {items.map((c) => {
          const images = (c.media ?? []).filter((m) => m.kind === 'IMAGE');
          // Constrained connections / lite devices: fewer images, thumbnails only.
          const cap = constrained ? 2 : 4;
          const gallery = images.length > 0 ? (
            <div className={`oi-intel-gallery oi-intel-gallery--${Math.min(images.length, cap)}`}>
              {images.slice(0, cap).map((m, i) => (
                <span key={m.url} className={i === cap - 1 && images.length > cap ? 'oi-intel-gallery__more' : undefined} data-more={i === cap - 1 && images.length > cap ? images.length - cap : undefined}>
                  <VariantImg
                    media={m}
                    prefer={constrained ? ['tiny', 'thumb', 'standard'] : ['thumb', 'standard']}
                    sizes="(max-width: 600px) 42vw, 220px"
                  />
                </span>
              ))}
            </div>
          ) : undefined;

          return (
            // content-visibility skips layout+paint for offscreen cards; the
            // intrinsic-size estimate keeps the scrollbar stable.
            <div key={c.id} className="oi-feed-slot"
              onMouseEnter={() => router.prefetch(`/intel/${c.id}`)}>
              <IntelCard
                variant={cardVariant(c)}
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
                        verified: c.author.profile?.isVerified,
                      }
                    : null,
                  relativeTime: relTime(c.publishedAt ?? c.createdAt),
                  title: c.title,
                  description: c.description,
                  verificationStatus: c.verificationStatus,
                  incidentStatus: c.incidentStatus,
                  evidence: (c.media ?? []).length,
                  stats: {
                    confirmations: c.stats.confirmations,
                    updates: c.stats.updates,
                    comments: c.stats.comments,
                    reactions: c.stats.reactions,
                  },
                  media: gallery,
                }}
                onPress={(id) => { router.prefetch(`/intel/${id}`); router.push(`/intel/${id}`); }}
                actions={
                  <>
                    <ActionBtn active={c.viewer?.reactions.includes('UPVOTE')} disabled={!signedIn}
                      onClick={() => void act(c.id, 'react')}>
                      <IUpvote size={14} /> {c.stats.reactions > 0 ? c.stats.reactions : 'React'}
                    </ActionBtn>
                    <ActionBtn disabled={!signedIn} onClick={(e) => { e.stopPropagation(); void act(c.id, 'confirm'); }}>
                      <ICheck size={14} strokeWidth={2} /> Confirm
                    </ActionBtn>
                    <ActionBtn onClick={() => router.push(`/intel/${c.id}`)}>
                      <IMessages size={14} /> {c.stats.comments || ''}
                    </ActionBtn>
                    <ActionBtn active={c.viewer?.reposted} disabled={!signedIn}
                      onClick={(e) => { e.stopPropagation(); void act(c.id, 'repost'); }}>
                      <IRepost size={14} /> {c.stats.reposts > 0 ? c.stats.reposts : 'Repost'}
                    </ActionBtn>
                    <ActionBtn active={c.viewer?.bookmarked} disabled={!signedIn} aria-label="Save report"
                      onClick={(e) => { e.stopPropagation(); void act(c.id, 'bookmark'); }}>
                      <IBookmark size={14} />
                    </ActionBtn>
                    <Menu
                      label="More actions"
                      align="end"
                      trigger={<IMore size={14} />}
                      items={[
                        { label: 'Open report', onSelect: () => router.push(`/intel/${c.id}`) },
                        ...(signedIn ? [{
                          label: 'Report this report',
                          hint: 'Flag wrong or inappropriate content',
                          danger: true,
                          onSelect: () => setFlagId(c.id),
                        }] : []),
                      ]}
                    />
                  </>
                }
              />
            </div>
          );
        })}
      </div>

      <div ref={sentinelRef} />
      {!cursor && items.length > 0 && (
        <p className="oi-caption" style={{ textAlign: 'center', padding: 'var(--oi-space-4)' }}>
          {looping ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <IRefresh size={12} /> Checking for new reports…
            </span>
          ) : (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <ICheckCircle size={12} /> {say.caughtUp} Keep scrolling for the latest.
            </span>
          )}
        </p>
      )}
      {cursor && (
        <div style={{ textAlign: 'center', padding: 'var(--oi-space-5)' }}>
          <Button variant="secondary" loading={loading} onClick={() => void load(segment, false, cursor)}>
            Load more
          </Button>
        </div>
      )}
      {flagged && (
        <p className="oi-caption" style={{ color: 'var(--oi-accent-primary)', textAlign: 'center' }}>{say.flagged}</p>
      )}
      <ReportDialog
        open={flagId !== null}
        path={flagId ? `/v1/intel/${flagId}/report` : ''}
        subject="Report this report — tell moderators what's wrong. Flags are reviewed."
        onClose={() => setFlagId(null)}
        onDone={(ok) => {
          if (!ok) return;
          setFlagged(true);
          setTimeout(() => setFlagged(false), 3000);
        }}
      />

      <Tour
        id="home"
        feature="feed"
        steps={[
          {
            target: '[data-tour="feed-segments"]',
            title: 'Your feeds',
            body: 'For you learns from what you follow. Following shows people and places you picked. Global is everything.',
          },
          {
            target: '[data-tour="feed-discover"]',
            title: 'Discover what\'s active',
            body: 'Trending areas and topics people are reporting on right now — tap one to explore.',
          },
          {
            target: '[data-tour="feed-cards"]',
            title: 'Reports',
            body: 'Each card shows where, what, and how much it\'s been confirmed. Tap one for the full report — and only confirm things you personally saw.',
          },
          {
            target: '[data-tour="nav-report"]',
            title: 'Share what you see',
            body: 'Saw something happen? Tap Report and describe it — it takes less than a minute.',
          },
        ]}
      />
    </ScreenStub>
  );
}

function ActionBtn({
  children, active, disabled, onClick, ...rest
}: {
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  onClick?: (e: React.MouseEvent) => void;
} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...rest}
      onClick={(e) => { e.stopPropagation(); onClick?.(e); }}
      disabled={disabled}
      className="oi-caption oi-press"
      style={{
        background: 'none', border: 'none', cursor: disabled ? 'default' : 'pointer',
        color: active ? 'var(--oi-accent-primary)' : 'var(--oi-text-secondary)',
        padding: '7px 10px', borderRadius: 'var(--oi-radius-md)',
        opacity: disabled ? 0.5 : 1, fontWeight: 500,
        display: 'inline-flex', alignItems: 'center', gap: 5,
      }}
    >
      {children}
    </button>
  );
}
