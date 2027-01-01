'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, EmptyState, FilterChip } from '@our-intel/ui';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import { IAlert, IX } from '../../../components/icons';

type GeoType = 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';

interface GeoHit {
  id: string;
  type: GeoType;
  name: string;
  path?: string[];
}

interface GeoFollowRow {
  id: string;
  targetType: GeoType;
  target?: { id?: string; name?: string; iso2?: string } | null;
  frequency: 'INSTANT' | 'DIGEST' | 'MUTED';
  categoryKeys: string[];
  country?: { id: string; iso2: string; name: string } | null;
  adminArea?: { id: string; name: string } | null;
  locality?: { id: string; name: string } | null;
  landmark?: { id: string; name: string } | null;
}

interface CollectionRow {
  id: string;
  name: string;
  kind: 'SAVED' | 'CUSTOM' | 'WATCH';
  _count?: { items: number; geoFollows: number };
  geoFollows?: GeoFollowRow[];
}

const FREQ_LABEL: Record<GeoFollowRow['frequency'], string> = {
  INSTANT: 'Straight away',
  DIGEST: 'Digest',
  MUTED: 'Off',
};

function flagEmoji(iso2?: string | null) {
  if (!iso2 || iso2.length !== 2) return '';
  return String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
}

function followName(f: GeoFollowRow) {
  const t = f.country ?? f.adminArea ?? f.locality ?? f.landmark;
  return { name: t?.name ?? 'Place', iso2: f.country?.iso2 ?? null, geoId: t?.id ?? '' };
}

/** Collections — saved report sets + named watchlists of places you follow. */
export default function CollectionsPage() {
  const [collections, setCollections] = useState<CollectionRow[]>([]);
  const [follows, setFollows] = useState<GeoFollowRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<'CUSTOM' | 'WATCH'>('WATCH');
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const geoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const [c, f] = await Promise.all([
      api.get<{ items: CollectionRow[] }>('/v1/collections?limit=50'),
      api.get<GeoFollowRow[]>('/v1/social/geo/following'),
    ]);
    setLoading(false);
    if (c.ok && c.data) setCollections(c.data.items);
    else setError(friendlyError(c.error, "Couldn't load your collections — try again shortly."));
    if (f.ok && f.data) setFollows(f.data);
  }, []);

  useEffect(() => { void load(); }, [load]);

  const createCollection = async () => {
    const name = newName.trim();
    if (!name) return;
    const res = await api.post<CollectionRow>('/v1/collections', { name, kind: newKind });
    if (res.ok) { setNewName(''); void load(); }
  };

  const searchGeo = (q: string) => {
    setGeoQuery(q);
    if (geoTimer.current) clearTimeout(geoTimer.current);
    if (q.trim().length < 2) { setGeoHits([]); return; }
    geoTimer.current = setTimeout(async () => {
      const res = await api.get<{ items?: GeoHit[] } | GeoHit[]>(
        `/v1/geography/search?q=${encodeURIComponent(q.trim())}&limit=6`);
      const rows = Array.isArray(res.data) ? res.data : (res.data?.items ?? []);
      if (res.ok) setGeoHits(rows);
    }, 250);
  };

  const addArea = async (collectionId: string, hit: GeoHit) => {
    const res = await api.post(`/v1/collections/${collectionId}/areas`, { type: hit.type, geoId: hit.id });
    if (res.ok) { setAddingTo(null); setGeoQuery(''); setGeoHits([]); void load(); }
  };

  const removeArea = async (collectionId: string, followId: string) => {
    await api.del(`/v1/collections/${collectionId}/areas/${followId}`);
    void load();
  };

  const setFrequency = async (f: GeoFollowRow, frequency: GeoFollowRow['frequency']) => {
    const { geoId } = followName(f);
    if (!geoId) return;
    await api.patch(`/v1/social/geo/${f.targetType}/${geoId}/follow`, { frequency });
    void load();
  };

  const unfollow = async (f: GeoFollowRow) => {
    const { geoId } = followName(f);
    if (!geoId) return;
    await api.del(`/v1/social/geo/${f.targetType}/${geoId}/follow`);
    void load();
  };

  const watches = collections.filter((c) => c.kind === 'WATCH');
  const saved = collections.filter((c) => c.kind !== 'WATCH');
  const collectedIds = new Set(watches.flatMap((w) => (w.geoFollows ?? []).map((g) => g.id)));
  const loose = follows.filter((f) => !collectedIds.has(f.id));

  return (
    <ScreenStub title="Collections" purpose="Saved report sets and places you're keeping an eye on.">
      {loading && <p className="oi-caption">Loading…</p>}
      {error && <EmptyState icon={<IAlert size={30} />} title="Collections unavailable" body={error}
        action={{ label: 'Retry', onPress: () => location.reload() }} />}

      {/* ---- create ---- */}
      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)', marginBottom: 'var(--oi-space-5)' }}>
        <input
          className="oi-input"
          style={{ flex: '1 1 220px' }}
          placeholder="Name a collection — e.g. Flooding Watch"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void createCollection(); }}
        />
        <FilterChip active={newKind === 'WATCH'} onClick={() => setNewKind('WATCH')}>Places</FilterChip>
        <FilterChip active={newKind === 'CUSTOM'} onClick={() => setNewKind('CUSTOM')}>Saved reports</FilterChip>
        <Button variant="secondary" size="sm" onClick={createCollection} disabled={!newName.trim()}>
          Create
        </Button>
      </div>

      {/* ---- watch collections ---- */}
      <section style={{ marginBottom: 'var(--oi-space-6)' }}>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Watchlists — places you follow</p>
        {watches.length === 0 && (
          <p className="oi-caption">Group places you follow into named watchlists like &ldquo;My Neighbourhood&rdquo; or &ldquo;Lagos Traffic Watch&rdquo;.</p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-4)' }}>
          {watches.map((c) => (
            <div key={c.id} className="oi-card" style={{ padding: 'var(--oi-space-4)' }}>
              <div className="oi-row" style={{ justifyContent: 'space-between', marginBottom: 'var(--oi-space-3)' }}>
                <span className="oi-card-title">{c.name}</span>
                <span className="oi-row" style={{ gap: 'var(--oi-space-2)' }}>
                  <Button variant="ghost" size="sm" onClick={() => setAddingTo(addingTo === c.id ? null : c.id)}>
                    + Add a place
                  </Button>
                  <Button variant="ghost" size="sm" onClick={async () => {
                    if (confirm(`Delete "${c.name}"? Places stay followed.`)) {
                      await api.del(`/v1/collections/${c.id}`); void load();
                    }
                  }}>Delete</Button>
                </span>
              </div>
              {(c.geoFollows ?? []).length > 0 && (
                <div className="oi-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {(c.geoFollows ?? []).map((f) => (
                    <span key={f.id} className="oi-chip">
                      {flagEmoji(f.country?.iso2)} {followName(f).name}
                      <button type="button" aria-label={`Stop watching ${followName(f).name}`}
                        style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'var(--oi-text-tertiary)', padding: '0 0 0 4px' }}
                        onClick={() => void removeArea(c.id, f.id)}><IX size={12} /></button>
                    </span>
                  ))}
                </div>
              )}
              {(c.geoFollows ?? []).length === 0 && (
                <p className="oi-caption">No places yet — add one below.</p>
              )}
              {addingTo === c.id && (
                <div style={{ marginTop: 'var(--oi-space-3)' }}>
                  <input
                    className="oi-input"
                    autoFocus
                    placeholder="Search for a place…"
                    value={geoQuery}
                    onChange={(e) => searchGeo(e.target.value)}
                  />
                  {geoHits.length > 0 && (
                    <div className="oi-stack" style={{ gap: 2, marginTop: 4 }}>
                      {geoHits.map((h) => (
                        <button key={`${h.type}-${h.id}`} type="button" className="oi-qa__item"
                          onClick={() => void addArea(c.id, h)}>
                          <span>{h.name}</span>
                          <span className="oi-caption">{h.type.toLowerCase().replace(/_/g, ' ')}{h.path?.length ? ` · ${h.path.join(' › ')}` : ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* ---- ungrouped follows ---- */}
      <section style={{ marginBottom: 'var(--oi-space-6)' }}>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Places you follow</p>
        {loose.length === 0 && (
          <p className="oi-caption">
            You&rsquo;re not following any places yet — follow one from a report, the map, or a watchlist above.
          </p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
          {loose.map((f) => {
            const { name, iso2 } = followName(f);
            return (
              <div key={f.id} className="oi-row" style={{
                justifyContent: 'space-between', flexWrap: 'wrap', gap: 'var(--oi-space-2)',
                padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)',
              }}>
                <span>{flagEmoji(iso2)} {name} <span className="oi-caption">· {f.targetType.toLowerCase().replace(/_/g, ' ')}</span></span>
                <span className="oi-row" style={{ gap: 6, alignItems: 'center' }}>
                  <span className="oi-caption">Alerts</span>
                  <select
                    className="oi-select"
                    aria-label={`Alerts for ${name}`}
                    value={f.frequency}
                    onChange={(e) => void setFrequency(f, e.target.value as GeoFollowRow['frequency'])}
                  >
                    {(Object.keys(FREQ_LABEL) as GeoFollowRow['frequency'][]).map((k) => (
                      <option key={k} value={k}>{FREQ_LABEL[k]}</option>
                    ))}
                  </select>
                  <Button variant="ghost" size="sm" onClick={() => void unfollow(f)}>Unfollow</Button>
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* ---- saved-report collections ---- */}
      <section>
        <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Saved report sets</p>
        {saved.length === 0 && (
          <p className="oi-caption">Group saved reports into sets — save a report, then file it here.</p>
        )}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-2)' }}>
          {saved.map((c) => (
            <div key={c.id} className="oi-row" style={{
              justifyContent: 'space-between',
              padding: 'var(--oi-space-3) 0', borderBottom: '1px solid var(--oi-border-subtle)',
            }}>
              <span className="oi-card-title">{c.name}</span>
              <span className="oi-row" style={{ gap: 'var(--oi-space-3)', alignItems: 'center' }}>
                <span className="oi-caption">{c._count?.items ?? 0} saved</span>
                <Button variant="ghost" size="sm" onClick={async () => {
                  if (confirm(`Delete "${c.name}"? Saved reports stay saved.`)) {
                    await api.del(`/v1/collections/${c.id}`); void load();
                  }
                }}>Delete</Button>
              </span>
            </div>
          ))}
        </div>
      </section>
    </ScreenStub>
  );
}
