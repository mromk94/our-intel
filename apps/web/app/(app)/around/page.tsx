'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Button, EmptyState, FilterChip, VerificationBadge, useToast } from '@our-intel/ui';
import { categoryColor } from '@our-intel/design-tokens';
import type { CategoryKey } from '@our-intel/design-tokens';
import type { VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint, IllusRadar, LoadingNote } from '../../../components/plain-ux';
import { api, getToken } from '../../../lib/api';
import { nudge, say } from '../../../lib/delight';
import { markExplored } from '../../../lib/learn';
import { friendlyError } from '../../../lib/plain';
import {
  IAround, IBell, ICheck, IChevronRight, ILocate, IMap, IPin, ISearch, IX, inlineIcon,
} from '../../../components/icons';

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL
  ?? 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const ATTRIBUTION = '© OpenStreetMap contributors © CARTO';
const STORE_KEY = 'oi-around-v1';

/* ------------------------------------------------------------------ types */

type Mode = 'AROUND' | 'NEIGHBOURHOOD' | 'CITY' | 'REGION' | 'CUSTOM';

interface AroundItem {
  id: string; public_ref: string; title: string | null; description: string;
  verification_status: string; incident_status: string | null; report_type: string;
  category_key: string | null; category_label: string | null;
  country_iso2: string | null; area_name: string | null; locality_name: string | null;
  locality_id: string | null; admin_area_id: string | null;
  lng: number; lat: number; distance_m: number; published_at: string | null;
  confirmations: number; comments: number;
}
interface AroundAnchor {
  kind: 'LOCALITY' | 'ADMIN_AREA' | 'POINT';
  source: 'picked' | 'coords' | 'home' | 'popular' | 'none';
  name: string; path: string[]; lng: number; lat: number;
  localityId: string | null; adminAreaId: string | null; countryId: string | null;
}
interface AroundArea { id: string; name: string; area_name: string | null; country_iso2: string | null; distance_km: number; reports: number }
interface AroundData {
  anchor: AroundAnchor | null;
  scope: { mode: Mode; radiusKm: number };
  stats: { total: number; last24h: number; developing: number; verified: number } | null;
  sections: { incidents: AroundItem[]; developing: AroundItem[]; community: AroundItem[] };
  timeline: { t: string; count: number; incidents: number }[];
  suggestions: { areas: AroundArea[]; categories: { id: string; key: string; label: string; count: number }[] };
  restricted?: boolean;
  follow?: { type: 'LOCALITY' | 'ADMIN_AREA'; id: string } | null;
}
interface GeoHit {
  type: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';
  id: string; name: string; path: string[]; population: number | null;
}
/** The user's explicit anchor choice — null = let the server pick (home/popular). */
interface AnchorPick { localityId?: string; adminAreaId?: string; lat?: number; lng?: number; label?: string }

const MODES: { key: Mode; label: string }[] = [
  { key: 'AROUND', label: 'Around me' },
  { key: 'NEIGHBOURHOOD', label: 'Neighbourhood' },
  { key: 'CITY', label: 'City' },
  { key: 'REGION', label: 'Region' },
  { key: 'CUSTOM', label: 'Custom' },
];

const SOURCE_LABEL: Record<AroundAnchor['source'], string> = {
  picked: 'Picked place',
  coords: 'Near your pin',
  home: 'Your home area',
  popular: 'Popular right now',
  none: '',
};

const flagEmoji = (iso2?: string | null) =>
  iso2 ? String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

const relTime = (iso?: string | null) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};

const fmtDist = (m?: number | null) => {
  if (m == null) return '';
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  return `${m < 9500 ? (m / 1000).toFixed(1) : Math.round(m / 1000)}km`;
};

/** Approximate ring polygon for the radius circle layer. */
function ringGeoJSON(lng: number, lat: number, km: number): GeoJSON.Feature {
  const R = 6371;
  const pts: [number, number][] = [];
  for (let i = 0; i <= 72; i++) {
    const b = (i / 72) * 2 * Math.PI;
    const dLat = (km / R) * Math.cos(b);
    const dLng = ((km / R) * Math.sin(b)) / Math.max(0.087, Math.cos((lat * Math.PI) / 180));
    pts.push([lng + (dLng * 180) / Math.PI, lat + (dLat * 180) / Math.PI]);
  }
  return { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} };
}

function loadPick(): AnchorPick | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as AnchorPick;
    return p && (p.localityId || p.adminAreaId || (p.lat != null && p.lng != null)) ? p : null;
  } catch { return null; }
}
function savePick(p: AnchorPick | null) {
  try {
    if (p) localStorage.setItem(STORE_KEY, JSON.stringify(p));
    else localStorage.removeItem(STORE_KEY);
  } catch { /* noop */ }
}

/**
 * AROUND YOU — location-aware discovery (Prompt 15).
 * Floating location selector (geo search + optional GPS — never auto-requested),
 * five scope modes, category filters, interactive mini-map with the scope ring,
 * tiered sections (incidents → developing → community), 72h activity timeline,
 * nearby-area + topic suggestions and a one-tap location subscription.
 */
export default function AroundPage() {
  const { toast } = useToast();
  const router = useRouter();
  const [pick, setPick] = useState<AnchorPick | null>(null);
  const [mode, setMode] = useState<Mode>('AROUND');

  /* Deep-link: /around?mode=NEIGHBOURHOOD preselects a discovery scope.
     Applied in an effect — a useState initializer races hydration and can
     leave the seg's aria state stale. */
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('mode');
    if (q && MODES.some((m) => m.key === q)) setMode(q as Mode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [radius, setRadius] = useState(30);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [data, setData] = useState<AroundData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [locating, setLocating] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  // Post-mount gate — getToken() during render diverges SSR/client.
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqSeq = useRef(0);

  /* restore a previous explicit anchor */
  useEffect(() => {
    markExplored('around');
 setPick(loadPick()); }, []);

  /* ---- data --------------------------------------------------------- */
  const load = useCallback(async () => {
    const seq = ++reqSeq.current;
    setLoading(true);
    setError(null);
    const p = new URLSearchParams();
    p.set('mode', mode);
    if (pick?.localityId) p.set('localityId', pick.localityId);
    else if (pick?.adminAreaId) p.set('adminAreaId', pick.adminAreaId);
    else if (pick?.lat != null && pick?.lng != null) { p.set('lat', String(pick.lat)); p.set('lng', String(pick.lng)); }
    if (mode === 'CUSTOM') p.set('radius', String(radius));
    if (categoryId) p.set('categoryId', categoryId);
    const r = await api.get<AroundData>(`/v1/map/around?${p}`);
    if (seq !== reqSeq.current) return; // a newer request superseded this one
    setLoading(false);
    if (!r.ok || !r.data) { setError(friendlyError(r.error, "Couldn't load this area — try again shortly.")); return; }
    setData(r.data);
  }, [pick, mode, radius, categoryId]);

  useEffect(() => { void load(); }, [load]);

  /* ---- follow state -------------------------------------------------- */
  useEffect(() => {
    setFollowed(false);
    if (!signedIn || !data?.follow) return;
    const target = data.follow;
    void api.get<Array<{ targetType: string; target?: { id: string } | null }>>('/v1/social/geo/following')
      .then((r) => {
        if (r.ok && r.data) {
          setFollowed(r.data.some((f) => f.targetType === target.type && f.target?.id === target.id));
        }
      });
  }, [data?.follow, signedIn]);

  const toggleFollow = useCallback(async () => {
    const f = data?.follow;
    if (!f || followBusy) return;
    setFollowBusy(true);
    const r = followed
      ? await api.del(`/v1/social/geo/${f.type}/${f.id}/follow`)
      : await api.post(`/v1/social/geo/${f.type}/${f.id}/follow`);
    if (r.ok) {
      setFollowed(!followed);
      nudge(10);
      toast(followed ? say.unfollowed : say.followed(data!.anchor?.name ?? 'this area'), 'success');
    }
    setFollowBusy(false);
  }, [data?.follow, followed, followBusy]);

  /* ---- geo search ---------------------------------------------------- */
  const onGeoQuery = useCallback((v: string) => {
    setGeoQuery(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (v.trim().length < 2) { setGeoHits([]); return; }
    searchTimer.current = setTimeout(async () => {
      const r = await api.get<{ items?: GeoHit[] } | GeoHit[]>(
        `/v1/geography/search?q=${encodeURIComponent(v.trim())}&limit=6`);
      const items = r.ok && r.data ? (Array.isArray(r.data) ? r.data : r.data.items ?? []) : [];
      setGeoHits(items);
    }, 260);
  }, []);

  const applyHit = useCallback((h: GeoHit) => {
    const next: AnchorPick = h.type === 'ADMIN_AREA' ? { adminAreaId: h.id, label: h.name }
      : h.type === 'COUNTRY' ? { adminAreaId: h.id, label: h.name }
      : { localityId: h.id, label: h.name };
    setPick(next); savePick(next);
    setGeoQuery(''); setGeoHits([]); setPickerOpen(false);
  }, []);

  const useMyLocation = useCallback(() => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'Your position' };
        setPick(next); savePick(next); setLocating(false); setPickerOpen(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }, []);

  const clearAnchor = useCallback(() => { setPick(null); savePick(null); setPickerOpen(false); }, []);

  /* ---- mini-map ------------------------------------------------------ */
  const anchor = data?.anchor ?? null;
  useEffect(() => {
    if (!mapEl.current || !anchor) return;
    if (!map.current) {
      let m: maplibregl.Map;
      try {
        m = new maplibregl.Map({
          container: mapEl.current,
          style: {
            version: 8,
            sources: { base: { type: 'raster', tiles: [TILE_URL], tileSize: 256, attribution: ATTRIBUTION } },
            layers: [{ id: 'base', type: 'raster', source: 'base' }],
          },
          center: [anchor.lng, anchor.lat],
          zoom: 11,
          attributionControl: false,
        });
      } catch { return; }
      m.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      m.on('load', () => {
        m.addSource('around', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        m.addSource('ring', { type: 'geojson', data: ringGeoJSON(anchor.lng, anchor.lat, data?.scope.radiusKm ?? 10) });
        m.addLayer({
          id: 'ring-fill', type: 'fill', source: 'ring',
          paint: { 'fill-color': '#4ea8ff', 'fill-opacity': 0.08 },
        });
        m.addLayer({
          id: 'ring-line', type: 'line', source: 'ring',
          paint: { 'line-color': '#4ea8ff', 'line-opacity': 0.4, 'line-width': 1.2, 'line-dasharray': [2, 2] },
        });
        m.addLayer({
          id: 'pts', type: 'circle', source: 'around',
          paint: {
            'circle-radius': ['case', ['get', 'incident'], 6, 4.5],
            'circle-color': ['coalesce', ['get', 'color'], '#4ea8ff'],
            'circle-opacity': 0.85,
            'circle-stroke-width': 1.5,
            'circle-stroke-color': '#0a0f1a',
          },
        });
        m.addLayer({
          id: 'anchor', type: 'circle', source: 'around', filter: ['get', 'anchor'],
          paint: {
            'circle-radius': 7, 'circle-color': '#4ea8ff',
            'circle-stroke-width': 3, 'circle-stroke-color': 'rgba(78,168,255,0.3)',
          },
        });
        m.on('click', 'pts', (e) => {
          const id = e.features?.[0]?.properties?.id as string | undefined;
          if (id) router.push(`/intel/${id}`);
        });
        m.on('mouseenter', 'pts', () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', 'pts', () => { m.getCanvas().style.cursor = ''; });
      });
      map.current = m;
    }
    const m = map.current;
    const paint = () => {
      const feats: GeoJSON.Feature[] = (data
        ? [...data.sections.incidents, ...data.sections.developing, ...data.sections.community]
        : []
      ).map((r) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
        properties: {
          id: r.id, incident: r.incident_status === 'ACTIVE' || r.incident_status === 'DEVELOPING',
          color: categoryColor((r.category_key ?? 'general') as CategoryKey),
          anchor: false,
        },
      }));
      feats.push({
        type: 'Feature', geometry: { type: 'Point', coordinates: [anchor.lng, anchor.lat] },
        properties: { anchor: true },
      });
      (m.getSource('around') as maplibregl.GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: feats });
      (m.getSource('ring') as maplibregl.GeoJSONSource | undefined)?.setData(ringGeoJSON(anchor.lng, anchor.lat, data?.scope.radiusKm ?? 10));
      const km = data?.scope.radiusKm ?? 10;
      const dLat = km / 111;
      const dLng = km / (111 * Math.max(0.2, Math.cos((anchor.lat * Math.PI) / 180)));
      m.fitBounds(
        [[anchor.lng - dLng, anchor.lat - dLat], [anchor.lng + dLng, anchor.lat + dLat]],
        { padding: 24, duration: 400, maxZoom: 15 },
      );
    };
    if (m.loaded()) paint();
    else m.once('load', paint);
  }, [anchor, data]);

  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);

  /* ---- render helpers ------------------------------------------------- */
  const items = data
    ? [...data.sections.incidents, ...data.sections.developing, ...data.sections.community]
    : [];
  const maxTl = Math.max(1, ...(data?.timeline.map((b) => b.count) ?? [1]));

  const anchorLabel = data?.anchor
    ? data.anchor.name
    : pick?.label ?? 'Choose a place';
  const anchorSource = data?.anchor ? SOURCE_LABEL[data.anchor.source] : '';

  const ItemRow = ({ r }: { r: AroundItem }) => (
    <button type="button" className="oi-around-item" onClick={() => router.push(`/intel/${r.id}`)}>
      <span className="oi-around-item__dot" style={{ background: categoryColor((r.category_key ?? 'general') as CategoryKey) }} aria-hidden="true" />
      <span className="oi-around-item__main">
        <span className="oi-around-item__title">{r.title ?? r.public_ref}</span>
        <span className="oi-caption oi-around-item__meta">
          {[r.locality_name ?? r.area_name, fmtDist(r.distance_m), relTime(r.published_at)]
            .filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="oi-around-item__side">
        <VerificationBadge status={r.verification_status as VerificationStatus} compact />
        <span className="oi-caption">
          {r.confirmations > 0 && <><ICheck size={11} style={inlineIcon} /> {r.confirmations} </>}
          {r.comments > 0 && <>{r.comments} cmt</>}
        </span>
        <IChevronRight size={14} style={{ color: 'var(--oi-text-tertiary)' }} />
      </span>
    </button>
  );

  return (
    <ScreenStub
      title="Around You"
      purpose="Local intelligence near the places you care about — no precise location required."
    >
      <Hint id="around-intro">
        Pick any place to explore what's reported around it — your position is only used if you tap "Use my location".
      </Hint>

      {/* ---- floating location bar ---- */}
      <div className="oi-around-bar">
        <button
          type="button"
          className="oi-around-anchor"
          onClick={() => setPickerOpen((o) => !o)}
          aria-expanded={pickerOpen}
        >
          <IAround size={18} />
          <span className="oi-around-anchor__name">{anchorLabel}</span>
          {anchorSource && <span className="oi-around-anchor__src">{anchorSource}</span>}
        </button>

        <div className="oi-seg" role="tablist" aria-label="Discovery scope">
          {MODES.map((m) => (
            <button
              key={m.key} role="tab" aria-selected={mode === m.key}
              onClick={() => setMode(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === 'CUSTOM' && (
          <label className="oi-around-radius">
            {radius}km
            <input
              type="range" min={2} max={300} value={radius}
              onChange={(e) => setRadius(Number(e.target.value))}
              aria-label="Custom radius in kilometres"
            />
          </label>
        )}

        <div className="oi-around-bar__actions">
          <Button variant="secondary" size="sm" onClick={useMyLocation} disabled={locating} iconLeft={<ILocate size={14} />}>
            {locating ? 'Locating…' : 'Use my location'}
          </Button>
          {data?.follow && (
            signedIn ? (
              <Button variant={followed ? 'secondary' : 'primary'} size="sm" onClick={() => void toggleFollow()} disabled={followBusy} iconLeft={<IBell size={14} />}>
                {followed ? 'Watching' : 'Watch this area'}
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => router.push('/auth/login')}>
                Sign in to watch
              </Button>
            )
          )}
        </div>
      </div>

      {/* ---- location picker popover ---- */}
      {pickerOpen && (
        <div className="oi-around-picker oi-surface">
          <div className="oi-search" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ISearch size={15} style={{ color: 'var(--oi-text-tertiary)', flex: 'none' }} />
            <input
              autoFocus
              value={geoQuery}
              onChange={(e) => onGeoQuery(e.target.value)}
              placeholder="Search a city, neighbourhood or country…"
              aria-label="Search for a place"
            />
            {pick && (
              <button className="oi-comment__action" onClick={clearAnchor}>
                <IX size={12} style={inlineIcon} /> Auto
              </button>
            )}
          </div>
          {geoHits.length > 0 && (
            <div className="oi-around-picker__hits" role="listbox">
              {geoHits.map((h) => (
                <button key={`${h.type}-${h.id}`} role="option" aria-selected={false}
                  className="oi-around-picker__hit" onClick={() => applyHit(h)}>
                  <IPin size={14} style={{ color: 'var(--oi-text-tertiary)', flex: 'none' }} />
                  <span>
                    <span className="oi-body-sm" style={{ fontWeight: 600 }}>{h.name}</span>
                    <span className="oi-caption" style={{ marginLeft: 8 }}>
                      {[...h.path].filter((x) => x !== h.name).join(' · ')} · {h.type.toLowerCase().replace('_', ' ')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <p className="oi-caption" style={{ margin: '6px 2px 0' }}>
            Browse anywhere — exact GPS is only used if you choose "Use my location".
          </p>
        </div>
      )}

      {/* ---- stats + categories ---- */}
      {data?.stats && (
        <div className="oi-row" style={{ flexWrap: 'wrap', gap: 14, margin: 'var(--oi-space-3) 0' }}>
          <span className="oi-caption"><strong>{data.stats.total}</strong> reports in scope</span>
          <span className="oi-caption"><strong>{data.stats.last24h}</strong> in 24h</span>
          <span className="oi-caption"><strong>{data.stats.developing}</strong> developing</span>
          <span className="oi-caption"><strong>{data.stats.verified}</strong> verified</span>
        </div>
      )}

      {(data?.suggestions.categories.length ?? 0) > 0 && (
        <div className="oi-strip" style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 'var(--oi-space-3)' }}>
          <FilterChip active={categoryId === null} onClick={() => setCategoryId(null)}>All topics</FilterChip>
          {data!.suggestions.categories.map((c) => (
            <FilterChip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(categoryId === c.id ? null : c.id)} count={c.count}>
              {c.label}
            </FilterChip>
          ))}
        </div>
      )}

      {error && <EmptyState icon={<IBell size={30} />} title="Couldn't load the area" body={error}
        action={{ label: 'Retry', onPress: () => void load() }} />}

      {/* key on anchor+mode: a change cross-fades the whole result surface
          instead of snapping — gentle "you moved somewhere" transition */}
      <div className="oi-around-grid oi-swap"
        key={`${mode}-${data?.anchor?.localityId ?? data?.anchor?.adminAreaId ?? `${data?.anchor?.lat}-${data?.anchor?.lng}`}`}>
        {/* ---- main column ---- */}
        <div className="oi-stack" style={{ gap: 'var(--oi-space-4)', minWidth: 0 }}>
          {loading && !data && <LoadingNote label={say.loadingAround} />}

          {data?.restricted && (
            <div className="oi-around-note" role="note">
              Reports in this country aren't visible at your current access level.
            </div>
          )}

          {data && !loading && items.length === 0 && !data.restricted && (
            <EmptyState
              icon={<IllusRadar />}
              title={say.nothingHere}
              body={categoryId ? say.quietTopic : say.quietScope}
            />
          )}

          {data && data.sections.incidents.length > 0 && (
            <section aria-label="Active incidents">
              <h3 className="oi-around-h oi-around-h--incident">Happening now</h3>
              <div className="oi-around-list">{data.sections.incidents.map((r) => <ItemRow key={r.id} r={r} />)}</div>
            </section>
          )}

          {data && data.sections.developing.length > 0 && (
            <section aria-label="Developing reports">
              <h3 className="oi-around-h oi-around-h--developing">Still developing</h3>
              <div className="oi-around-list">{data.sections.developing.map((r) => <ItemRow key={r.id} r={r} />)}</div>
            </section>
          )}

          {data && data.sections.community.length > 0 && (
            <section aria-label="Community reports">
              <h3 className="oi-around-h">Community &amp; info</h3>
              <div className="oi-around-list">{data.sections.community.map((r) => <ItemRow key={r.id} r={r} />)}</div>
            </section>
          )}
        </div>

        {/* ---- rail ---- */}
        <aside className="oi-around-rail">
          {anchor && <div ref={mapEl} className="oi-around-map" aria-label="Area map" />}

          {data && data.timeline.some((b) => b.count > 0) && (
            <div className="oi-card oi-around-card">
              <p className="oi-overline">Last 72 hours</p>
              <div className="oi-around-tl" role="img"
                aria-label={`${data.timeline.reduce((a, b) => a + b.count, 0)} reports over the last 72 hours`}>
                {data.timeline.map((b) => (
                  <span key={b.t} className="oi-around-tl__bar"
                    style={{ height: `${Math.max(4, (b.count / maxTl) * 100)}%` }}
                    title={`${b.count} report${b.count === 1 ? '' : 's'}${b.incidents ? ` · ${b.incidents} incident${b.incidents === 1 ? '' : 's'}` : ''}`}>
                    {b.incidents > 0 && (
                      <i style={{ height: `${(b.incidents / Math.max(1, b.count)) * 100}%` }} aria-hidden="true" />
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {(data?.suggestions.areas.length ?? 0) > 0 && (
            <div className="oi-card oi-around-card">
              <p className="oi-overline">Nearby areas</p>
              <div className="oi-stack" style={{ gap: 2 }}>
                {data!.suggestions.areas.slice(0, 6).map((a) => (
                  <button key={a.id} type="button" className="oi-around-area"
                    onClick={() => { const next = { localityId: a.id, label: a.name }; setPick(next); savePick(next); }}>
                    <span className="oi-body-sm" style={{ flex: 1, textAlign: 'left' }}>
                      {flagEmoji(a.country_iso2)} {a.name}
                      <span className="oi-caption" style={{ marginLeft: 6 }}>{a.area_name}</span>
                    </span>
                    <span className="oi-caption">{fmtDist(a.distance_km * 1000)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </aside>
      </div>
    </ScreenStub>
  );
}
