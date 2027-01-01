'use client';

import { useEffect, useState } from 'react';
import { EmptyState } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { IAlert, ICheckCircle, inlineIcon } from '../../../components/icons';

interface Geo {
  id: string;
  name: string;
}

interface Champion {
  id: string;
  title: { key: string; name: string; artwork: string | null };
  holder: {
    id: string;
    handle: string;
    displayName: string | null;
    avatarUrl: string | null;
    verified: boolean;
  };
  status: 'UPCOMING' | 'ACTIVE' | 'COMPLETED' | 'HISTORICAL';
  jurisdiction: { country?: string; adminArea?: string; locality?: string } | null;
  period: { start: string; end: string };
  achievement: { points: number } | null;
}

interface Board {
  scope: string;
  scopeId: string;
  current: Champion | null;
  previous: Champion[];
}

type Scope = 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY';

function fmtPeriod(p: { start: string; end: string }) {
  const f = (iso: string) =>
    new Date(iso).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
  return `${f(p.start)} – ${f(p.end)}`;
}

function jurisdictionLabel(j: Champion['jurisdiction']) {
  if (!j) return '';
  return [j.locality, j.adminArea, j.country].filter(Boolean).join(', ');
}

/** Community champions — jurisdictional recognition titles, current + historical. */
export default function ChampionsPage() {
  const [countries, setCountries] = useState<Geo[]>([]);
  const [adminAreas, setAdminAreas] = useState<Geo[]>([]);
  const [localities, setLocalities] = useState<Geo[]>([]);
  const [countryId, setCountryId] = useState('');
  const [adminAreaId, setAdminAreaId] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [scope, setScope] = useState<Scope>('COUNTRY');
  const [board, setBoard] = useState<Board | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.get<{ items?: Geo[] } | Geo[]>('/v1/geography/countries').then((res) => {
      const list = Array.isArray(res.data) ? res.data : res.data?.items ?? [];
      setCountries(list.map((c: any) => ({ id: c.id, name: c.name })));
    });
  }, []);

  useEffect(() => {
    setAdminAreas([]);
    setLocalities([]);
    setAdminAreaId('');
    setLocalityId('');
    if (!countryId) return;
    void api.get<{ items?: Geo[] } | Geo[]>(`/v1/geography/countries/${countryId}/admin-areas`).then((res) => {
      const list = Array.isArray(res.data) ? res.data : res.data?.items ?? [];
      setAdminAreas(list.map((a: any) => ({ id: a.id, name: a.name })));
    });
  }, [countryId]);

  useEffect(() => {
    setLocalities([]);
    setLocalityId('');
    if (!adminAreaId) return;
    void api.get<{ items?: Geo[] } | Geo[]>(`/v1/geography/admin-areas/${adminAreaId}/localities`).then((res) => {
      const list = Array.isArray(res.data) ? res.data : res.data?.items ?? [];
      setLocalities(list.map((l: any) => ({ id: l.id, name: l.name })));
    });
  }, [adminAreaId]);

  // Effective jurisdiction = the deepest selected level.
  const effective: { scope: Scope; scopeId: string } | null =
    scope === 'LOCALITY' && localityId
      ? { scope, scopeId: localityId }
      : scope === 'ADMIN_AREA' && adminAreaId
        ? { scope, scopeId: adminAreaId }
        : scope === 'COUNTRY' && countryId
          ? { scope, scopeId: countryId }
          : null;

  useEffect(() => {
    if (!effective) {
      setBoard(null);
      return;
    }
    setLoading(true);
    setError(null);
    void api
      .get<Board>(`/v1/reputation/champions?scope=${effective.scope}&scopeId=${effective.scopeId}`)
      .then((res) => {
        setLoading(false);
        if (res.ok && res.data) setBoard(res.data);
        else setError(friendlyError(res.error, "Couldn't load champions — try again shortly."));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effective?.scope, effective?.scopeId]);

  return (
    <ScreenStub
      title="Champions"
      purpose="Community champions — the leading contributors each jurisdiction recognizes every period."
    >
      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-4)' }}>
        <select
          className="oi-select"
          aria-label="Country"
          value={countryId}
          onChange={(e) => { setCountryId(e.target.value); setScope('COUNTRY'); }}
        >
          <option value="">Choose a country…</option>
          {countries.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {adminAreas.length > 0 && (
          <select
            className="oi-select"
            aria-label="Region"
            value={adminAreaId}
            onChange={(e) => { setAdminAreaId(e.target.value); setScope('ADMIN_AREA'); }}
          >
            <option value="">Whole country</option>
            {adminAreas.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        )}
        {localities.length > 0 && (
          <select
            className="oi-select"
            aria-label="Locality"
            value={localityId}
            onChange={(e) => { setLocalityId(e.target.value); setScope('LOCALITY'); }}
          >
            <option value="">Whole region</option>
            {localities.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        )}
      </div>

      {loading && <p className="oi-caption">Loading champions…</p>}
      {error && (
        <EmptyState icon={<IAlert size={30} />} title="Champions unavailable" body={error}
          action={{ label: 'Retry', onPress: () => location.reload() }} />
      )}
      {!loading && !error && !effective && (
        <EmptyState
          title="Pick a place"
          body="Champions are recognized per country, region or community — choose a jurisdiction to see its title holders."
        />
      )}
      {!loading && !error && effective && board && !board.current && board.previous.length === 0 && (
        <EmptyState
          title="No champions yet"
          body="This jurisdiction hasn't awarded a champion yet — the top contributor each period earns the title."
        />
      )}

      {board?.current && (
        <section className="oi-card" style={{ padding: 'var(--oi-space-5)', marginBottom: 'var(--oi-space-4)' }}>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>
            {board.current.status === 'UPCOMING' ? 'Incoming champion' : 'Current champion'}
          </p>
          <div className="oi-row" style={{ alignItems: 'center', gap: 'var(--oi-space-3)' }}>
            {board.current.holder.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={board.current.holder.avatarUrl} alt="" width={48} height={48}
                style={{ borderRadius: '50%' }} />
            ) : (
              <span className="oi-avatar" aria-hidden>{board.current.holder.handle.slice(0, 2).toUpperCase()}</span>
            )}
            <div className="oi-stack" style={{ gap: 2 }}>
              <span className="oi-card-title">
                {board.current.holder.displayName ?? board.current.holder.handle}
                {board.current.holder.verified && (
                  <ICheckCircle size={14} style={inlineIcon} aria-label="Verified" />
                )}
              </span>
              <span className="oi-caption">
                {board.current.title.name} · {jurisdictionLabel(board.current.jurisdiction)}
              </span>
              <span className="oi-caption">
                {fmtPeriod(board.current.period)}
                {board.current.achievement ? ` · ${board.current.achievement.points} pts` : ''}
              </span>
            </div>
          </div>
        </section>
      )}

      {board && board.previous.length > 0 && (
        <section>
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-2)' }}>Previous champions</p>
          <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
            {board.previous.map((c) => (
              <div key={c.id} className="oi-card oi-row" style={{ padding: 'var(--oi-space-3)', justifyContent: 'space-between' }}>
                <div className="oi-stack" style={{ gap: 2 }}>
                  <span className="oi-body-sm">{c.holder.displayName ?? c.holder.handle}</span>
                  <span className="oi-caption">{fmtPeriod(c.period)}</span>
                </div>
                <span className="oi-caption">
                  {c.achievement ? `${c.achievement.points} pts` : c.status === 'COMPLETED' ? 'Completed' : 'Past holder'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </ScreenStub>
  );
}
