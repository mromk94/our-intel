'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, EmptyState, FilterChip, SkeletonCard, StatCard, VerificationBadge } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { ILive } from '../../../components/icons';
import { IAlert, IArrowUp, IChevronRight, IFeed, IGlobe, inlineIcon } from '../../../components/icons';
import type { VerificationStatus } from '@our-intel/shared-types';

interface Scope {
  level: 'global' | 'country' | 'adminArea' | 'locality';
  name: string;
  path: string[];
  iso2?: string | null;
}

interface PulseData {
  scope: Scope;
  totals: {
    reports: number; unverified: number; corroborated: number;
    verified: number; disputed: number; falseOrRetracted: number;
  };
  last24h: { reports: number; developing: number; active: number };
  activeIncidents: number;
  developingSituations: number;
  categories: Array<{ categoryId: string | null; key: string; label: string; count: number }>;
  recentChanges: Array<{ publicRef: string; toStatus: string; rationale: string; at: string }>;
  children: Array<{ type: 'country' | 'adminArea' | 'locality'; id: string; name: string; iso2?: string; reports: number }>;
}

interface TrendItem {
  topic: string;
  categoryKey: string | null;
  categoryId: string | null;
  countryId: string | null;
  areaId: string | null;
  country: string | null;
  area: string | null;
  reports: number;
  distinctAuthors: number;
  confirmations: number;
  acceptedEvidence: number;
  freshReports: number;
  score: number;
}

interface SummaryData {
  scope: Scope;
  generatedAt: string;
  dataFreshness: { newestReportAt: string; ageMinutes: number } | null;
  summary: string[];
  verifiedVsUnverified: { verified: number; corroborated: number; unverified: number };
  sources: Array<{ id: string; publicRef: string; title?: string | null; verificationStatus: string; publishedAt: string }>;
  limitations: string[];
}

interface FeedReport {
  id: string;
  publicRef: string;
  title: string;
  verificationStatus: VerificationStatus | null;
  publishedAt: string | null;
  createdAt: string;
  category?: { key: string; label: string } | null;
  country?: { iso2: string; name: string } | null;
  adminArea?: { name: string } | null;
  locality?: { name: string } | null;
  _count?: { confirmations: number; comments: number };
}

const WINDOWS = [
  { key: 24, label: '24h' },
  { key: 72, label: '3d' },
  { key: 168, label: '7d' },
];

const flagEmoji = (iso2?: string | null) =>
  iso2 ? String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

/**
 * Trends + Intel Pulse — ranked trending topics (volume × concentration ×
 * contributor independence × evidence × momentum), hierarchical area
 * drill-down, and a fully-sourced deterministic area summary.
 */
function TrendsPageInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [scope, setScope] = useState<{ countryId?: string; adminAreaId?: string; localityId?: string }>({});
  const [windowHours, setWindowHours] = useState(24);
  const [pulse, setPulse] = useState<PulseData | null>(null);
  const [trends, setTrends] = useState<TrendItem[]>([]);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [loading, setLoading] = useState(true);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [reports, setReports] = useState<FeedReport[]>([]);
  const [reportsCursor, setReportsCursor] = useState<string | null>(null);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [showAllTrends, setShowAllTrends] = useState(false);
  const reportsRef = useRef<HTMLElement | null>(null);

  const scopeParams = useCallback((s: typeof scope) => {
    const p = new URLSearchParams();
    if (s.localityId) p.set('localityId', s.localityId);
    else if (s.adminAreaId) p.set('adminAreaId', s.adminAreaId);
    else if (s.countryId) p.set('countryId', s.countryId);
    return p;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    const p = scopeParams(scope);
    p.set('windowHours', String(windowHours));
    const [pl, tr] = await Promise.all([
      api.get<PulseData>(`/v1/pulse?${scopeParams(scope)}`),
      api.get<{ items: TrendItem[] }>(`/v1/trends?${p}`),
    ]);
    setLoading(false);
    if (pl.ok && pl.data) setPulse(pl.data);
    if (tr.ok && tr.data) setTrends(tr.data.items ?? []);
    setSummary(null);
    setShowSummary(false);
  }, [scope, windowHours, scopeParams]);

  useEffect(() => { void load(); }, [load]);

  const activeTrend = trends.find((t) => t.categoryId != null && t.categoryId === categoryId) ?? null;

  const loadReports = useCallback(async (cursor?: string | null) => {
    setReportsLoading(true);
    const p = scopeParams(scope);
    p.set('sort', 'new');
    p.set('limit', '8');
    if (categoryId) p.set('categoryId', categoryId);
    if (cursor) p.set('cursor', cursor);
    const res = await api.get<{ items: FeedReport[]; meta?: { nextCursor?: string | null } }>(`/v1/feed/global?${p}`);
    setReportsLoading(false);
    if (res.ok && res.data) {
      setReports((prev) => (cursor ? [...prev, ...res.data!.items] : res.data!.items));
      setReportsCursor(res.data.meta?.nextCursor ?? null);
    }
  }, [scope, scopeParams, categoryId]);

  useEffect(() => { void loadReports(); }, [loadReports]);

  // Deep-link params land post-mount (useSearchParams in an initializer is a
  // hydration mismatch — same class of bug as ?mode= on /around).
  useEffect(() => {
    const cid = params.get('categoryId');
    if (cid) setCategoryId(cid);
    setScope({
      countryId: params.get('countryId') ?? undefined,
      adminAreaId: params.get('adminAreaId') ?? undefined,
      localityId: params.get('localityId') ?? undefined,
    });
  }, [params]);

  const loadSummary = useCallback(async () => {
    const res = await api.get<SummaryData>(`/v1/pulse/summary?${scopeParams(scope)}`);
    if (res.ok && res.data) {
      setSummary(res.data);
      setShowSummary(true);
    }
  }, [scope, scopeParams]);

  const drill = (child: PulseData['children'][number]) => {
    if (child.type === 'country') setScope({ countryId: child.id });
    else if (child.type === 'adminArea') setScope({ countryId: scope.countryId, adminAreaId: child.id });
    else setScope({ ...scope, localityId: child.id });
  };

  const drillUp = (level: 'global' | 'country' | 'adminArea') => {
    if (level === 'global') setScope({});
    else if (level === 'country') setScope({ countryId: scope.countryId });
    else setScope({ countryId: scope.countryId, adminAreaId: scope.adminAreaId });
  };

  return (
    <ScreenStub title="Trends" purpose="What the world is reporting — real volume, not engagement.">
      {/* ---- scope breadcrumb ---- */}
      {pulse && pulse.scope.level !== 'global' && (
        <nav className="oi-crumbs" aria-label="Location">
          <button type="button" onClick={() => drillUp('global')}><IGlobe size={14} style={inlineIcon} /> Global</button>
          {pulse.scope.path.slice(0, -1).map((seg, i) => (
            <span key={seg}>
              <span className="sep" aria-hidden="true">›</span>
              <button type="button" onClick={() => drillUp(i === 0 ? 'country' : 'adminArea')}>
                {i === 0 ? `${flagEmoji(pulse.scope.iso2 ?? undefined)} ` : ''}{seg}
              </button>
            </span>
          ))}
          <span className="sep" aria-hidden="true">›</span>
          <span className="here">{pulse.scope.name}</span>
        </nav>
      )}

      {/* ---- pulse stats ---- */}
      {pulse && (
        <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-3)', marginBottom: 'var(--oi-space-4)' }}>
          <StatCard label="Reports" value={pulse.totals.reports} />
          <StatCard label="Verified" value={pulse.totals.verified} />
          <StatCard label="Corroborated" value={pulse.totals.corroborated} />
          <StatCard label="Active incidents" value={pulse.activeIncidents} />
          <StatCard label="Developing" value={pulse.developingSituations} />
          <StatCard label="Disputed" value={pulse.totals.disputed} />
        </div>
      )}

      {/* ---- trends ---- */}
      <div className="oi-row" style={{ marginBottom: 'var(--oi-space-3)' }}>
        {WINDOWS.map((w) => (
          <FilterChip key={w.key} active={windowHours === w.key} onClick={() => setWindowHours(w.key)}>
            {w.label}
          </FilterChip>
        ))}
      </div>

      {loading && <p className="oi-caption">Crunching…</p>}
      {!loading && trends.length === 0 && (
        <EmptyState icon={<ILive size={30} />} title="No trends in this scope" body="Widen the window or drill up a level." />
      )}

      <div className="oi-stack" style={{ gap: 0 }}>
        {(showAllTrends ? trends : trends.slice(0, 8)).map((t, i) => {
          const active = t.categoryId != null && t.categoryId === categoryId;
          return (
            <button
              key={`${t.topic}-${t.area}-${i}`}
              type="button"
              aria-pressed={active}
              className="oi-row oi-trend-row"
              style={{
                justifyContent: 'space-between',
                padding: 'var(--oi-space-4) var(--oi-space-2)',
                background: 'none', border: 'none',
                borderBottom: '1px solid var(--oi-border-subtle)',
                cursor: 'pointer', textAlign: 'left', width: '100%',
                color: 'inherit', font: 'inherit',
              }}
              onClick={() => {
                setCategoryId(active ? null : t.categoryId);
                if (!active) reportsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
            >
              <span className="oi-stat-value" style={{ fontSize: 20, width: 32 }}>{i + 1}</span>
              <div className="oi-stack" style={{ flex: 1, gap: 2 }}>
                <span className="oi-card-title">{t.topic}</span>
                <span className="oi-caption">
                  {flagEmoji(t.country)} {t.area ?? t.country ?? 'Worldwide'} · {t.reports} reports from {t.distinctAuthors} sources
                  {t.acceptedEvidence > 0 ? ` · ${t.acceptedEvidence} evidence` : ''}
                  {t.confirmations > 0 ? ` · ${t.confirmations} confirmations` : ''}
                </span>
              </div>
              <span className="oi-caption" title="Fresh share of weekly volume">
                {t.freshReports}<IArrowUp size={11} style={inlineIcon} /> in window
              </span>
              <IChevronRight size={14} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {!showAllTrends && trends.length > 8 && (
        <button
          type="button"
          className="oi-caption"
          style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)', padding: 'var(--oi-space-2) 0', textAlign: 'left' }}
          onClick={() => setShowAllTrends(true)}
        >
          Show all {trends.length} trends
        </button>
      )}
      <section ref={(el) => { reportsRef.current = el; }} style={{ marginTop: 'var(--oi-space-5)' }}>
        <div className="oi-row" style={{ justifyContent: 'space-between', marginBottom: 'var(--oi-space-2)' }}>
          <p className="oi-overline" style={{ margin: 0 }}>
            {activeTrend
              ? `Reports — ${activeTrend.topic}${activeTrend.area ? ` · ${activeTrend.area}` : ''}`
              : categoryId ? 'Filtered reports' : 'Latest reports'}
          </p>
          {categoryId && (
            <button
              type="button"
              className="oi-caption"
              style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)' }}
              onClick={() => setCategoryId(null)}
            >
              Clear filter
            </button>
          )}
        </div>
        {reportsLoading && reports.length === 0 && <SkeletonCard />}
        {!reportsLoading && reports.length === 0 && (
          <EmptyState
            icon={<IFeed size={30} />}
            title="Nothing here yet"
            body="No public reports match this view right now."
          />
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-3)' }}>
          {reports.map((r) => (
            <Link
              key={r.id}
              href={`/intel/${r.id}`}
              className="oi-card oi-row"
              style={{ alignItems: 'center', gap: 'var(--oi-space-3)', textDecoration: 'none', color: 'inherit' }}
            >
              <div className="oi-stack" style={{ flex: 1, gap: 4, minWidth: 0 }}>
                <span className="oi-row" style={{ gap: 'var(--oi-space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span className="oi-card-title" style={{ fontSize: '0.95rem' }}>{r.title}</span>
                  {r.verificationStatus && <VerificationBadge status={r.verificationStatus} compact />}
                </span>
                <span className="oi-meta">
                  {r.publicRef} · {r.category?.label ?? 'Report'}
                  {(r.locality?.name ?? r.adminArea?.name ?? r.country?.name) && ` · ${r.locality?.name ?? r.adminArea?.name ?? r.country?.name}`}
                  {' · '}{new Date(r.publishedAt ?? r.createdAt).toLocaleDateString()}
                </span>
                {r._count && (
                  <span className="oi-meta">
                    {r._count.confirmations} confirmations · {r._count.comments} comments
                  </span>
                )}
              </div>
              <IChevronRight size={14} aria-hidden="true" />
            </Link>
          ))}
          {reportsLoading && reports.length > 0 && <SkeletonCard />}
          {reportsCursor && !reportsLoading && (
            <Button variant="ghost" onClick={() => void loadReports(reportsCursor)}>Load more reports</Button>
          )}
        </div>
      </section>

      {/* ---- drill-down ---- */}
      {pulse && pulse.children.filter((c) => c.reports > 0).length > 0 && (
        <section style={{ marginTop: 'var(--oi-space-5)' }}>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>
            Drill down — {pulse.scope.level === 'global' ? 'countries' : pulse.scope.level === 'country' ? 'states & regions' : 'cities & localities'}
          </p>
          <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)' }}>
            {pulse.children.filter((c) => c.reports > 0).slice(0, 12).map((c) => (
              <FilterChip key={c.id} active={false} onClick={() => drill(c)}>
                {flagEmoji(c.iso2)} {c.name} · {c.reports}
              </FilterChip>
            ))}
          </div>
        </section>
      )}

      {/* ---- recent status changes ---- */}
      {pulse && pulse.recentChanges.length > 0 && (
        <section style={{ marginTop: 'var(--oi-space-5)' }}>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Recent status changes</p>
          {pulse.recentChanges.map((d, i) => (
            <p key={i} className="oi-caption" style={{ margin: '2px 0' }}>
              {d.publicRef} → {d.toStatus} — {d.rationale}
            </p>
          ))}
        </section>
      )}

      {/* ---- extractive summary ---- */}
      <section style={{ marginTop: 'var(--oi-space-6)' }}>
        <div className="oi-row" style={{ justifyContent: 'space-between' }}>
          <p className="oi-overline">Intel Pulse — area summary</p>
          <button
            className="oi-caption"
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)' }}
            onClick={() => void loadSummary()}
          >
            {showSummary ? 'Regenerate' : 'Generate summary'}
          </button>
        </div>
        {showSummary && summary && (
          <div className="oi-card" style={{ padding: 'var(--oi-space-4)' }}>
            {summary.summary.map((s, i) => (
              <p key={i} className="oi-card-title" style={{ fontWeight: 500, margin: '0 0 8px' }}>{s}</p>
            ))}
            <p className="oi-caption">
              Verified {summary.verifiedVsUnverified.verified} · corroborated {summary.verifiedVsUnverified.corroborated} · unverified {summary.verifiedVsUnverified.unverified}
              {summary.dataFreshness && ` · freshest report ${summary.dataFreshness.ageMinutes}m before generation`}
            </p>
            {summary.limitations.length > 0 && (
              <>
                <p className="oi-overline" style={{ marginTop: 'var(--oi-space-3)' }}>Limitations</p>
                {summary.limitations.map((l, i) => (
                  <p key={i} className="oi-caption" style={{ color: 'var(--oi-warning, #b45309)' }}><IAlert size={12} style={inlineIcon} /> {l}</p>
                ))}
              </>
            )}
            <p className="oi-overline" style={{ marginTop: 'var(--oi-space-3)' }}>Sources</p>
            {summary.sources.slice(0, 8).map((s) => (
              <button
                key={s.publicRef}
                className="oi-caption"
                style={{ display: 'block', border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-accent-primary)', textAlign: 'left', padding: 0, margin: '2px 0' }}
                onClick={() => router.push(`/intel/${s.id}`)}
              >
                {s.publicRef} · {s.verificationStatus} · {s.title ?? 'Untitled'}
              </button>
            ))}
            <p className="oi-caption" style={{ opacity: 0.6, marginTop: 'var(--oi-space-2)' }}>
              Generated {new Date(summary.generatedAt).toLocaleString()} — extractive summary; no claims beyond the sources listed.
            </p>
          </div>
        )}
      </section>
    </ScreenStub>
  );
}

export default function TrendsPage() {
  return (
    <Suspense>
      <TrendsPageInner />
    </Suspense>
  );
}
