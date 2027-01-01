'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Button, EmptyState, FilterChip, VerificationBadge, useToast } from '@our-intel/ui';
import { categoryColor } from '@our-intel/design-tokens';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint, LoadingNote } from '../../../components/plain-ux';
import { api, getToken } from '../../../lib/api';
import { nudge, say } from '../../../lib/delight';
import { markExplored } from '../../../lib/learn';
import { friendlyError } from '../../../lib/plain';
import {
  IAround, IBell, ICheck, IChevronRight, IClock, IDigest, IPin, ISearch, IX, inlineIcon,
} from '../../../components/icons';

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL
  ?? 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const ATTRIBUTION = '© OpenStreetMap contributors © CARTO';

type Kind = 'MORNING' | 'EVENING' | 'WEEKLY' | 'MANUAL';
const KINDS: { key: Kind; label: string; hint: string }[] = [
  { key: 'MORNING', label: 'Morning', hint: 'overnight developments' },
  { key: 'EVENING', label: 'Evening', hint: 'the day so far' },
  { key: 'WEEKLY', label: 'Weekly digest', hint: 'the last seven days' },
  { key: 'MANUAL', label: 'Manual', hint: 'last 24 hours, on demand' },
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface BriefReport {
  id: string; publicRef: string; title: string; excerpt: string;
  verificationStatus: VerificationStatus; publishedAt: string | null; eventAt: string | null;
  place: string; category: { key: string; label: string } | null;
  confirmations: number; comments: number; evidence: number; href: string;
}
interface BriefIncident {
  id: string; publicRef: string; title: string; status: string; place: string;
  category: { key: string; label: string } | null; reportCount: number; updateCount: number;
  newReports: { linkedAt: string; report: { id: string; publicRef: string; title: string | null; verificationStatus: string } }[];
  newUpdates: { id: string; body: string; createdAt: string }[];
  href: string;
}
interface BriefResolved {
  id: string; publicRef: string; title: string; place: string;
  resolvedAt: string; reportCount: number; summary: string | null; href: string;
}
interface Briefing {
  kind: Kind; generatedAt: string; windowHours: number;
  personalized: boolean; scope: string;
  sections: {
    developments: { verified: BriefReport[]; unverified: BriefReport[] };
    incidents: BriefIncident[];
    community: BriefReport[];
    resolved: BriefResolved[];
    trending: { categoryId: string; adminAreaId: string | null; reports: number }[];
  };
  mapPoints: { id: string; lng: number; lat: number }[];
}
interface BriefingPrefs {
  enabled: { morning: boolean; evening: boolean; weekly: boolean };
  times: { morning: string; evening: string; weeklyHour: string };
  weeklyDay: number; tz: string;
  include: { countryIds: string[]; adminAreaIds: string[]; localityIds: string[]; categoryIds: string[] };
}
interface GeoHit { id: string; type: string; name: string; path?: string[] }
interface Category { id: string; key: string; label: string }

const rel = (iso?: string | null) => {
  if (!iso) return '';
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 60) return `${Math.max(m, 1)}m ago`;
  if (m < 1440) return `${Math.round(m / 60)}h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const STATUS_TONE: Record<string, string> = {
  DEVELOPING: 'var(--oi-accent-info)', ACTIVE: 'var(--oi-accent-warning)',
  RESOLVED: 'var(--oi-accent-success)', MONITORING: 'var(--oi-text-tertiary)',
};

function ReportCard({ r, confirmed }: { r: BriefReport; confirmed?: boolean }) {
  const key = (r.category?.key ?? 'general') as CategoryKey;
  return (
    <Link href={r.href} className="oi-brief-card" style={{ textDecoration: 'none' }}>
      <span className="oi-brief-card__cat" style={{ color: categoryColor(key) }}>
        {r.category?.label ?? 'General'}
      </span>
      <span className="oi-brief-card__title">{r.title}</span>
      <span className="oi-brief-card__meta">
        <VerificationBadge status={r.verificationStatus} compact />
        <span>{r.place}</span>
        <span><IClock size={11} style={inlineIcon} /> {rel(r.publishedAt)}</span>
      </span>
      <span className="oi-brief-card__counts">
        {r.confirmations > 0 && <span><ICheck size={11} style={inlineIcon} /> {r.confirmations} confirmations</span>}
        {r.evidence > 0 && <span>{r.evidence} evidence</span>}
        {r.comments > 0 && <span>{r.comments} comments</span>}
        {!confirmed && <span className="oi-brief-card__flag">community submission</span>}
      </span>
      <span className="oi-brief-card__src">Source: {r.publicRef} →</span>
    </Link>
  );
}

/** Your Daily Briefing — a personalized editorial digest of real platform data. */
export default function BriefingPage() {
  const { toast } = useToast();
  const [kind, setKind] = useState<Kind>('MORNING');
  const [data, setData] = useState<Briefing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Post-mount gate — reading getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);

  const [prefs, setPrefs] = useState<BriefingPrefs | null>(null);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [cats, setCats] = useState<Category[]>([]);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [picked, setPicked] = useState<{ id: string; type: string; name: string }[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mapEl = useRef<HTMLDivElement | null>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const seq = useRef(0);

  const load = useCallback(async (k: Kind) => {
    const my = ++seq.current;
    setLoading(true);
    const r = await api.get<Briefing>(`/v1/briefing?kind=${k}`);
    if (my !== seq.current) return;
    setLoading(false);
    if (r.ok && r.data) { setData(r.data); setError(null); }
    else setError(friendlyError(r.error, "Couldn't build your briefing — try again shortly."));
  }, []);

  const manualGenerate = useCallback(async (k: Kind) => {
    const r = await api.post<Briefing>('/v1/briefing/generate', { kind: k });
    if (r.ok && r.data) { setData(r.data); toast('Your briefing is ready.', 'success'); nudge(10); }
    else toast(friendlyError(r.error, 'Generation failed'), 'error');
  }, [toast]);

  useEffect(() => {
    markExplored('briefing');
 if (signedIn) void load(kind); else setLoading(false); }, [kind, load, signedIn]);

  useEffect(() => {
    if (!signedIn || !prefsOpen || prefs) return;
    void api.get<BriefingPrefs>('/v1/briefing/preferences').then(async (r) => {
      if (r.ok && r.data) setPrefs(r.data);
    });
    void api.get<{ items?: Category[] } | Category[]>('/v1/categories').then((r) => {
      const items = r.ok && r.data ? (Array.isArray(r.data) ? r.data : r.data.items ?? []) : [];
      setCats(items.slice(0, 14));
    });
  }, [signedIn, prefsOpen, prefs]);

  /* ---- mini map ---- */
  useEffect(() => {
    if (!data || !mapEl.current) return;
    if (!map.current) {
      map.current = new maplibregl.Map({
        container: mapEl.current,
        style: { version: 8, sources: { osm: { type: 'raster', tiles: [TILE_URL], tileSize: 256, attribution: ATTRIBUTION } }, layers: [{ id: 'osm', type: 'raster', source: 'osm' }] },
        center: [-73.98, 40.72], zoom: 10, attributionControl: false,
        interactive: false,
      });
      map.current.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      map.current.on('load', () => {
        map.current!.addSource('brief', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.current!.addLayer({
          id: 'brief-dots', type: 'circle', source: 'brief',
          paint: { 'circle-radius': 5, 'circle-color': '#4da3ff', 'circle-opacity': 0.85, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#0a1220' },
        });
      });
    }
    const pts = data.mapPoints ?? [];
    const feats = pts.map((p) => ({ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] }, properties: {} }));
    const m = map.current;
    const set = () => {
      (m.getSource('brief') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: feats });
      if (pts.length) {
        const lngs = pts.map((p) => p.lng); const lats = pts.map((p) => p.lat);
        m.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 40, maxZoom: 11, duration: 0 });
      }
    };
    if (m.loaded()) set(); else m.once('load', set);
    m.resize();
  }, [data]);

  /* ---- geo include search ---- */
  const onGeoQuery = (v: string) => {
    setGeoQuery(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (v.trim().length < 2) { setGeoHits([]); return; }
    searchTimer.current = setTimeout(async () => {
      const r = await api.get<{ items?: GeoHit[] } | GeoHit[]>(`/v1/geography/search?q=${encodeURIComponent(v.trim())}&limit=6`);
      setGeoHits(r.ok && r.data ? (Array.isArray(r.data) ? r.data : r.data.items ?? []) : []);
    }, 260);
  };

  const savePrefs = async (patch: Partial<BriefingPrefs>) => {
    if (!prefs) return;
    const r = await api.put<BriefingPrefs>('/v1/briefing/preferences', patch);
    if (r.ok && r.data) { setPrefs(r.data); toast('Briefing settings saved', 'success'); }
    else toast("Couldn't save — try again", 'error');
  };

  const s = data?.sections;
  const generated = data ? new Date(data.generatedAt) : null;

  return (
    <ScreenStub
      title="Your Daily Briefing"
      purpose="A personal intelligence brief — sourced entirely from real platform reports."
    >
      <Hint id="briefing-honesty">
        Confirmed items are separated from unverified community submissions — nothing here is generated or assumed.
      </Hint>

      {/* ---- masthead ---- */}
      <header className="oi-brief-hero">
        <p className="oi-overline">Your daily briefing</p>
        <h1 className="oi-brief-hero__title">
          {generated?.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        </h1>
        <p className="oi-brief-hero__sub">
          {data ? (
            <>
              Covering <strong>{data.scope}</strong> · last {data.windowHours}h
              {generated && <> · generated {generated.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</>}
              {!data.personalized && <> · <em>not personalized yet — follow places to focus it</em></>}
            </>
          ) : signedIn ? 'Assembling your brief…' : 'Sign in to get your briefing.'}
        </p>
        <div className="oi-brief-hero__controls">
          <div className="oi-seg" role="tablist" aria-label="Briefing kind">
            {KINDS.map((k) => (
              <button key={k.key} role="tab" aria-selected={kind === k.key}
                className={`oi-seg__btn${kind === k.key ? ' is-active' : ''}`}
                onClick={() => setKind(k.key)}>
                {k.label}
              </button>
            ))}
          </div>
          <div className="oi-row" style={{ gap: 8 }}>
            {signedIn && (
              <Button size="sm" variant="secondary" onClick={() => void manualGenerate(kind)}>
                Generate now
              </Button>
            )}
            {signedIn && (
              <Button size="sm" variant="ghost" onClick={() => setPrefsOpen((v) => !v)}>
                <IDigest size={13} style={inlineIcon} /> Schedule
              </Button>
            )}
          </div>
        </div>
      </header>

      {!signedIn && !loading && (
        <EmptyState icon={<IBell size={30} />} title="Sign in for your briefing"
          body="The briefing is built from the places, topics and incidents you follow."
          action={{ label: 'Sign in', onPress: () => { location.href = '/login'; } }} />
      )}
      {loading && <LoadingNote label={say.loadingBriefing} />}
      {error && <EmptyState icon={<IDigest size={30} />} title="Briefing unavailable" body={error}
        action={{ label: 'Retry', onPress: () => void load(kind) }} />}

      {/* ---- schedule & scope prefs ---- */}
      {prefsOpen && signedIn && (
        <section className="oi-brief-prefs">
          <p className="oi-overline" style={{ marginBottom: 'var(--oi-space-3)' }}>Delivery schedule</p>
          {!prefs && <p className="oi-caption">Loading settings…</p>}
          {prefs && (
            <>
              <div className="oi-brief-prefs__grid">
                {(['morning', 'evening', 'weekly'] as const).map((k) => (
                  <label key={k} className="oi-brief-prefs__row">
                    <input type="checkbox" checked={prefs.enabled[k]}
                      onChange={(e) => void savePrefs({ enabled: { ...prefs.enabled, [k]: e.target.checked } })} />
                    <span className="oi-brief-prefs__name">{k === 'weekly' ? 'Weekly digest' : `${k[0].toUpperCase()}${k.slice(1)} briefing`}</span>
                    <input
                      type="time"
                      className="oi-input"
                      disabled={!prefs.enabled[k]}
                      value={k === 'morning' ? prefs.times.morning : k === 'evening' ? prefs.times.evening : prefs.times.weeklyHour}
                      onChange={(e) => void savePrefs({
                        times: { ...prefs.times, [k === 'morning' ? 'morning' : k === 'evening' ? 'evening' : 'weeklyHour']: e.target.value },
                      })}
                    />
                    {k === 'weekly' && (
                      <select className="oi-input" disabled={!prefs.enabled.weekly} value={prefs.weeklyDay}
                        onChange={(e) => void savePrefs({ weeklyDay: Number(e.target.value) })}>
                        {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                      </select>
                    )}
                  </label>
                ))}
                <label className="oi-brief-prefs__row">
                  <span className="oi-brief-prefs__name">Timezone</span>
                  <input className="oi-input" value={prefs.tz} placeholder="e.g. America/New_York"
                    onChange={(e) => setPrefs({ ...prefs, tz: e.target.value })}
                    onBlur={() => void savePrefs({ tz: prefs.tz })} />
                </label>
              </div>

              <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>Include in your briefing</p>
              <p className="oi-caption" style={{ marginBottom: 'var(--oi-space-3)' }}>
                Followed places, topics and incidents are always included — add extras here.
              </p>
              <div className="oi-brief-prefs__search">
                <ISearch size={14} style={{ color: 'var(--oi-text-tertiary)' }} />
                <input className="oi-input" placeholder="Add a place — city, region, country…"
                  value={geoQuery} onChange={(e) => onGeoQuery(e.target.value)} />
              </div>
              {geoHits.length > 0 && (
                <div className="oi-brief-prefs__hits">
                  {geoHits.map((h) => (
                    <button key={h.id} className="oi-brief-prefs__hit"
                      onClick={() => {
                        if (!prefs) return;
                        const inc = { ...prefs.include };
                        if (h.type === 'LOCALITY' && !inc.localityIds.includes(h.id)) inc.localityIds = [...inc.localityIds, h.id];
                        else if (h.type === 'ADMIN_AREA' && !inc.adminAreaIds.includes(h.id)) inc.adminAreaIds = [...inc.adminAreaIds, h.id];
                        else if (h.type === 'COUNTRY' && !inc.countryIds.includes(h.id)) inc.countryIds = [...inc.countryIds, h.id];
                        else return;
                        setPicked((p) => [...p, { id: h.id, type: h.type, name: h.name }]);
                        setGeoQuery(''); setGeoHits([]);
                        void savePrefs({ include: inc });
                      }}>
                      <IPin size={12} style={inlineIcon} /> {h.name}
                      <span className="oi-caption"> · {h.type.toLowerCase().replace('_', ' ')}</span>
                    </button>
                  ))}
                </div>
              )}
              {picked.length > 0 && (
                <div className="oi-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  {picked.map((p) => (
                    <span key={p.id} className="oi-tag">
                      {p.name}
                      <button className="oi-comment__action" aria-label={`Remove ${p.name}`}
                        onClick={() => {
                          if (!prefs) return;
                          const inc = {
                            countryIds: prefs.include.countryIds.filter((x) => x !== p.id),
                            adminAreaIds: prefs.include.adminAreaIds.filter((x) => x !== p.id),
                            localityIds: prefs.include.localityIds.filter((x) => x !== p.id),
                            categoryIds: prefs.include.categoryIds,
                          };
                          setPicked((prev) => prev.filter((x) => x.id !== p.id));
                          void savePrefs({ include: inc });
                        }}>
                        <IX size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {cats.length > 0 && (
                <div className="oi-row" style={{ flexWrap: 'wrap', gap: 6, marginTop: 'var(--oi-space-3)' }}>
                  {cats.map((c) => {
                    const on = prefs.include.categoryIds.includes(c.id);
                    return (
                      <FilterChip key={c.id} active={on}
                        onClick={() => void savePrefs({
                          include: {
                            ...prefs.include,
                            categoryIds: on
                              ? prefs.include.categoryIds.filter((x) => x !== c.id)
                              : [...prefs.include.categoryIds, c.id],
                          },
                        })}>{c.label}</FilterChip>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      {data && s && (
        <>
          {/* ---- map snippet ---- */}
          {data.mapPoints.length > 0 && (
            <div className="oi-brief-mapwrap">
              <div ref={mapEl} className="oi-brief-map" aria-label="Briefing map" />
              <p className="oi-caption" style={{ marginTop: 6 }}>
                <IAround size={12} style={inlineIcon} /> {data.mapPoints.length} briefing item{data.mapPoints.length === 1 ? '' : 's'} on the map
              </p>
            </div>
          )}

          {/* ---- top developments ---- */}
          <section className="oi-brief-section">
            <h2 className="oi-brief-h"><span className="oi-brief-h__rule" />Top developments</h2>
            {s.developments.verified.length === 0 && s.developments.unverified.length === 0 && (
              <p className="oi-caption">Nothing new in your scope this window.</p>
            )}
            <div className="oi-brief-grid">
              {s.developments.verified.map((r) => <ReportCard key={r.id} r={r} confirmed />)}
            </div>
            {s.developments.unverified.length > 0 && (
              <>
                <p className="oi-overline" style={{ margin: 'var(--oi-space-4) 0 var(--oi-space-2)' }}>
                  From the community — not yet verified
                </p>
                <div className="oi-brief-grid">
                  {s.developments.unverified.map((r) => <ReportCard key={r.id} r={r} />)}
                </div>
              </>
            )}
          </section>

          {/* ---- followed incidents ---- */}
          {s.incidents.length > 0 && (
            <section className="oi-brief-section">
              <h2 className="oi-brief-h"><span className="oi-brief-h__rule" />Incidents you follow</h2>
              <div className="oi-brief-grid">
                {s.incidents.map((i) => (
                  <Link key={i.id} href={i.href} className="oi-brief-card oi-brief-card--incident" style={{ textDecoration: 'none' }}>
                    <span className="oi-brief-card__meta">
                      <span className="oi-brief-status" style={{ color: STATUS_TONE[i.status] ?? 'var(--oi-text-tertiary)' }}>
                        {i.status}
                      </span>
                      <span className="oi-caption">{i.publicRef} · {i.place}</span>
                    </span>
                    <span className="oi-brief-card__title">{i.title}</span>
                    <span className="oi-brief-card__meta">
                      {i.newReports.length > 0 && <span>{i.newReports.length} new report{i.newReports.length === 1 ? '' : 's'}</span>}
                      {i.newUpdates.length > 0 && <span>{i.newUpdates.length} update{i.newUpdates.length === 1 ? '' : 's'}</span>}
                      <span>{i.reportCount} reports total</span>
                    </span>
                    {i.newReports.slice(0, 2).map((l) => (
                      <span key={l.report.id} className="oi-caption" style={{ display: 'block' }}>
                        <IChevronRight size={11} style={inlineIcon} /> {l.report.title ?? l.report.publicRef}
                      </span>
                    ))}
                    {i.newUpdates.slice(0, 1).map((u) => (
                      <span key={u.id} className="oi-caption" style={{ display: 'block', fontStyle: 'italic' }}>
                        “{u.body.slice(0, 110)}{u.body.length > 110 ? '…' : ''}”
                      </span>
                    ))}
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* ---- community updates ---- */}
          {s.community.length > 0 && (
            <section className="oi-brief-section">
              <h2 className="oi-brief-h"><span className="oi-brief-h__rule" />Community updates</h2>
              <div className="oi-brief-grid">
                {s.community.map((r) => <ReportCard key={r.id} r={r} />)}
              </div>
            </section>
          )}

          {/* ---- resolved ---- */}
          {s.resolved.length > 0 && (
            <section className="oi-brief-section">
              <h2 className="oi-brief-h"><span className="oi-brief-h__rule" />Recently resolved</h2>
              <div className="oi-brief-grid">
                {s.resolved.map((i) => (
                  <Link key={i.id} href={i.href} className="oi-brief-card" style={{ textDecoration: 'none' }}>
                    <span className="oi-brief-card__meta">
                      <span className="oi-brief-status" style={{ color: 'var(--oi-accent-success)' }}>RESOLVED</span>
                      <span>{i.place}</span>
                      <span>{rel(i.resolvedAt)}</span>
                    </span>
                    <span className="oi-brief-card__title">{i.title}</span>
                    {i.summary && <span className="oi-caption">{i.summary.slice(0, 140)}</span>}
                    <span className="oi-brief-card__src">{i.reportCount} reports · {i.publicRef} →</span>
                  </Link>
                ))}
              </div>
            </section>
          )}

          {/* ---- trending ---- */}
          {s.trending.length > 0 && (
            <section className="oi-brief-section">
              <h2 className="oi-brief-h"><span className="oi-brief-h__rule" />Trending subjects</h2>
              <div className="oi-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                {s.trending.map((t, i) => (
                  <Link key={`${t.categoryId}-${t.adminAreaId ?? i}`} href="/trends" className="oi-tag" style={{ textDecoration: 'none' }}>
                    {cats.find((c) => c.id === t.categoryId)?.label ?? 'Reports'} · {t.reports} this window
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </ScreenStub>
  );
}
