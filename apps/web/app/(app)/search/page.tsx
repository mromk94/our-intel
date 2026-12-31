'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { EmptyState, FilterChip, IntelCard, SearchField } from '@our-intel/ui';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { IncidentStatus, VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';

interface SearchReport {
  id: string;
  publicRef: string;
  title?: string | null;
  description: string;
  verificationStatus: VerificationStatus;
  incidentStatus?: IncidentStatus | null;
  publishedAt?: string | null;
  createdAt: string;
  category?: { key: string; label: string } | null;
  country?: { iso2: string; name: string } | null;
  adminArea?: { id: string; name: string } | null;
  locality?: { id: string; name: string } | null;
  author?: { handle: string } | null;
  anonymousDisplay?: boolean;
  _count?: { confirmations: number; comments: number };
}

interface SearchPerson {
  handle: string;
  profile?: { displayName?: string; avatarUrl?: string; isVerified?: boolean } | null;
}

interface SearchPlace {
  id: string;
  name: string;
  kind: string;
  adminArea?: { name: string } | null;
  country?: { iso2: string; name: string } | null;
}

interface SearchResult {
  parsed: {
    keywords: string;
    placeTerm?: string;
    resolvedPlace?: { kind: string; name: string } | null;
    temporal?: string;
    filters: Record<string, unknown>;
  };
  reports: SearchReport[];
  people: SearchPerson[];
  places: SearchPlace[];
}

const VERIFICATION_OPTS = [
  { key: '', label: 'Any status' },
  { key: 'UNVERIFIED', label: 'Unverified' },
  { key: 'CORROBORATED', label: 'Corroborated' },
  { key: 'VERIFIED', label: 'Verified' },
  { key: 'DISPUTED', label: 'Disputed' },
];

const INCIDENT_OPTS = [
  { key: '', label: 'Any incident' },
  { key: 'DEVELOPING', label: 'Developing' },
  { key: 'ACTIVE', label: 'Active' },
  { key: 'RESOLVED', label: 'Resolved' },
];

function relTime(iso?: string | null) {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/**
 * Search — natural-language ("flooding in Lagos today"), structured
 * filters, and three result domains (reports / people / places). The API
 * echoes back exactly what it parsed so nothing is silently inferred.
 */
export default function SearchPage() {
  const router = useRouter();
  const [q, setQ] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState('');
  const [incidentStatus, setIncidentStatus] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState<Array<{ id: string; key: string; label: string }>>([]);

  const run = useCallback(async (query?: string) => {
    setLoading(true);
    const p = new URLSearchParams();
    const term = (query ?? q).trim();
    if (term) p.set('q', term);
    if (verification) p.set('verification', verification);
    if (incidentStatus) p.set('incidentStatus', incidentStatus);
    if (categoryId) p.set('categoryId', categoryId);
    const res = await api.get<SearchResult>(`/v1/search?${p}`);
    setLoading(false);
    if (res.ok && res.data) setResult(res.data);
  }, [q, verification, incidentStatus, categoryId]);

  useEffect(() => {
    void api.get<{ items?: Array<{ id: string; key: string; label: string }> } | Array<{ id: string; key: string; label: string }>>('/v1/categories')
      .then((r) => {
        const rows = Array.isArray(r.data) ? r.data : (r.data?.items ?? []);
        if (r.ok) setCategories(rows);
      });
  }, []);

  useEffect(() => {
    if (result) void run();
  }, [verification, incidentStatus, categoryId]); // re-query on filter change

  const interpreted = result?.parsed;
  const interpretation: string[] = [];
  if (interpreted?.resolvedPlace) {
    interpretation.push(`📍 ${interpreted.resolvedPlace.name} (${interpreted.resolvedPlace.kind.replace(/([A-Z])/g, ' $1').toLowerCase()})`);
  } else if (interpreted?.placeTerm) {
    interpretation.push(`📍 "${interpreted.placeTerm}" — no matching place`);
  }
  if (interpreted?.temporal) interpretation.push(`🕒 ${interpreted.temporal}`);
  if (interpreted?.keywords) interpretation.push(`🔎 "${interpreted.keywords}"`);

  return (
    <ScreenStub title="Search" purpose="Find reports, correspondents and places — try &quot;flooding in Lagos today&quot;.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run();
        }}
      >
        <SearchField
          placeholder="Reports, places, people — e.g. road disruptions around Lekki"
          autoFocus
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </form>

      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', margin: 'var(--oi-space-4) 0' }}>
        {VERIFICATION_OPTS.map((o) => (
          <FilterChip key={o.key} active={verification === o.key} onClick={() => setVerification(o.key)}>
            {o.label}
          </FilterChip>
        ))}
        {INCIDENT_OPTS.map((o) => (
          <FilterChip key={o.key} active={incidentStatus === o.key} onClick={() => setIncidentStatus(o.key)}>
            {o.label}
          </FilterChip>
        ))}
        <select
          className="oi-select"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          aria-label="Category filter"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
      </div>

      {interpretation.length > 0 && (
        <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-4)' }}>
          Understood: {interpretation.join(' · ')}
        </p>
      )}

      {loading && <p className="oi-caption">Searching…</p>}

      {result && !loading && (
        <>
          {result.places.length > 0 && (
            <section>
              <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>Places</p>
              {result.places.map((pl) => (
                <button
                  key={pl.id}
                  className="oi-card oi-card--interactive"
                  style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 'var(--oi-space-2)' }}
                  onClick={() => router.push(`/trends?localityId=${pl.id}`)}
                >
                  <span className="oi-card-title">{pl.name}</span>
                  <span className="oi-caption" style={{ marginLeft: 8 }}>
                    {pl.kind}{pl.adminArea ? ` · ${pl.adminArea.name}` : ''}{pl.country ? ` · ${pl.country.name}` : ''}
                  </span>
                </button>
              ))}
            </section>
          )}

          {result.people.length > 0 && (
            <section>
              <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>People</p>
              {result.people.map((u) => (
                <button
                  key={u.handle}
                  className="oi-card oi-card--interactive"
                  style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 'var(--oi-space-2)' }}
                  onClick={() => router.push(`/u/${u.handle}`)}
                >
                  <span className="oi-card-title">{u.profile?.displayName ?? `@${u.handle}`}</span>
                  <span className="oi-caption" style={{ marginLeft: 8 }}>
                    @{u.handle}{u.profile?.isVerified ? ' ✓' : ''}
                  </span>
                </button>
              ))}
            </section>
          )}

          <section>
            <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>
              Reports{result.reports.length ? ` (${result.reports.length})` : ''}
            </p>
            {result.reports.length === 0 && (
              <EmptyState
                icon="🔎"
                title="No reports match"
                body="Try broader keywords, a different place, or clearing filters."
              />
            )}
            <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
              {result.reports.map((r) => (
                <IntelCard
                  key={r.id}
                  intel={{
                    id: r.id,
                    countryCode: r.country?.iso2 ?? 'UN',
                    country: r.country?.name ?? 'Unknown',
                    region: r.adminArea?.name,
                    locality: r.locality?.name,
                    category: r.category
                      ? { key: r.category.key as CategoryKey, label: r.category.label }
                      : undefined,
                    author: r.author ? { username: r.author.handle } : null,
                    relativeTime: relTime(r.publishedAt ?? r.createdAt),
                    title: r.title ?? undefined,
                    description: r.description,
                    verificationStatus: r.verificationStatus,
                    incidentStatus: r.incidentStatus ?? undefined,
                    stats: {
                      confirmations: r._count?.confirmations ?? 0,
                      updates: 0,
                      comments: r._count?.comments ?? 0,
                      reactions: 0,
                    },
                  }}
                  onPress={(id) => router.push(`/intel/${id}`)}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </ScreenStub>
  );
}
