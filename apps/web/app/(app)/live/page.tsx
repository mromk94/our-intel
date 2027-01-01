'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '../../../lib/api';
import { onEvent } from '../../../lib/realtime';
import { ICheck, inlineIcon } from '../../../components/icons';

interface Broadcast {
  id: string;
  publicRef: string;
  title: string;
  description: string | null;
  status: 'LIVE' | 'ENDED' | 'TERMINATED';
  precision: string;
  lat: number | null;
  lng: number | null;
  access: string;
  viewerCount: number;
  peakViewers: number;
  startedAt: string;
  replayUrl: string | null;
  country: { iso2: string; name: string } | null;
  adminArea: { name: string } | null;
  locality: { name: string } | null;
  category: { key: string; label: string } | null;
  linkedReport: { publicRef: string; title: string | null } | null;
  host: { handle: string; profile?: { displayName: string; isVerified: boolean } } | null;
}

const CATEGORIES = ['emergency', 'security', 'weather', 'infrastructure', 'traffic', 'public_activity', 'general'];

export default function LivePage() {
  const [items, setItems] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState('');
  const [country, setCountry] = useState('');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'live' | 'replays'>('live');
  const [mapMode, setMapMode] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const p = new URLSearchParams({ limit: '30', status: tab });
    if (category) p.set('category', category);
    if (country) p.set('country', country);
    if (search.trim()) p.set('search', search.trim());
    const res = await api.get<{ items: Broadcast[] }>(`/v1/live?${p}`);
    if (res.ok) setItems(res.data?.items ?? []);
    else setError(res.error ?? 'Failed to load');
    setLoading(false);
  }, [category, country, search, tab]);

  useEffect(() => { void load(); }, [load]);

  // Realtime: new broadcasts + endings update the list in place.
  useEffect(() => {
    const off1 = onEvent('live', 'broadcast.live', () => void load());
    const off2 = onEvent('live', 'broadcast.ended', () => void load());
    const off3 = onEvent('live', 'broadcast.terminated', () => void load());
    return () => { off1(); off2(); off3(); };
  }, [load]);

  return (
    <div className="live-page">
      <header className="live-head">
        <h1>Intel Live</h1>
        <Link href="/live/new" className="live-golive">● Go Live</Link>
      </header>

      <div className="live-filters">
        <div className="live-tabs">
          <button className={tab === 'live' ? 'on' : ''} onClick={() => setTab('live')}>Live now</button>
          <button className={tab === 'replays' ? 'on' : ''} onClick={() => setTab('replays')}>Replays</button>
          <button className={mapMode ? 'on' : ''} onClick={() => setMapMode(!mapMode)}>Map</button>
        </div>
        <input
          placeholder="Search broadcasts…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}
        </select>
        <input
          placeholder="Country (e.g. NG)"
          value={country}
          maxLength={2}
          style={{ width: 110 }}
          onChange={(e) => setCountry(e.target.value.toUpperCase())}
        />
      </div>

      {loading && <p className="clip-dim">Loading…</p>}
      {error && <p className="clip-dim">{error}</p>}
      {!loading && items.length === 0 && (
        <p className="clip-dim">
          {tab === 'live' ? 'Nothing live right now — be the first to broadcast.' : 'No replays yet.'}
        </p>
      )}

      {mapMode ? (
        <div className="live-map">
          {items.filter((b) => b.lat != null).map((b) => (
            <Link key={b.id} href={`/live/${b.id}`} className="live-map-pin"
              style={{ left: `${((b.lng! + 180) / 360) * 100}%`, top: `${((90 - b.lat!) / 180) * 100}%` }}>
              <span className="live-pin-dot" /> {b.viewerCount}
            </Link>
          ))}
          <p className="clip-dim" style={{ position: 'absolute', bottom: 8, left: 12 }}>
            {items.filter((b) => b.lat != null).length} broadcasts with shared location
            {items.some((b) => b.lat == null) ? ' · some broadcasters keep location hidden' : ''}
          </p>
        </div>
      ) : (
        <div className="live-grid">
          {items.map((b) => (
            <Link key={b.id} href={`/live/${b.id}`} className="live-card">
              <div className="live-card-top">
                {b.status === 'LIVE'
                  ? <span className="live-badge"><span className="live-dot oi-live-ring" aria-hidden="true" /> LIVE</span>
                  : <span className="live-badge ended">REPLAY</span>}
                <span className="live-viewers">👁 {b.viewerCount}{b.peakViewers > b.viewerCount ? ` · peak ${b.peakViewers}` : ''}</span>
              </div>
              <h3>{b.title}</h3>
              <p className="live-card-meta">
                {b.host ? `@${b.host.handle}` : 'Anonymous correspondent'}
                {b.host?.profile?.isVerified && <> <ICheck size={12} strokeWidth={2.2} style={inlineIcon} /></>}
                {' · '}{[b.locality?.name, b.adminArea?.name, b.country?.name].filter(Boolean).join(', ') || 'Location hidden'}
              </p>
              <div className="live-card-tags">
                {b.category ? <span>{b.category.label}</span> : null}
                {b.access !== 'PUBLIC' ? <span>🔒 {b.access.toLowerCase().replace('_', ' ')}</span> : null}
                {b.linkedReport ? <span>↳ {b.linkedReport.publicRef}</span> : null}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
