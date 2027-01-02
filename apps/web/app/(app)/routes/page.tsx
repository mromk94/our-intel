'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Button, EmptyState, VerificationBadge, useToast } from '@our-intel/ui';
import type { VerificationStatus } from '@our-intel/shared-types';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint, LoadingNote } from '../../../components/plain-ux';
import { api, getToken } from '../../../lib/api';
import { friendlyError } from '../../../lib/plain';
import {
  IBell, ICheck, IChevronRight, ILocate, IMap, IPin, ISearch, IX, inlineIcon,
} from '../../../components/icons';

const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL
  ?? 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const ATTRIBUTION = '© OpenStreetMap contributors © CARTO';

/* ------------------------------------------------------------------ types */

type EndpointKind = 'point' | 'locality' | 'adminArea' | 'landmark' | 'geoFollow';

interface RouteEndpoint {
  kind: EndpointKind;
  lat?: number; lng?: number; label?: string;
  localityId?: string; adminAreaId?: string; landmarkId?: string; geoFollowId?: string;
}

interface GeoHit {
  type: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';
  id: string; name: string; path: string[];
}

interface SavedRoute {
  id: string; name: string; originLabel: string | null; destLabel: string | null;
  originLat: number; originLng: number; destLat: number; destLng: number;
  corridorKm: number;
}

interface Finding {
  reportId: string; publicRef: string; title: string | null; excerpt: string;
  kind: string;
  category: { key: string; label: string } | null;
  location: { lat: number; lng: number; area: string | null; locality: string | null; country: string | null };
  distanceFromRouteM: number; proximity: 'ON_ROUTE' | 'ADJACENT' | 'NEARBY';
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  verificationStatus: string; incidentStatus: string | null;
  signals: string[]; independentReports: number; ageHours: number | null;
  resolved: boolean; stale: boolean; conflicting: boolean; impactNote: string;
}

interface Analysis {
  route: {
    provider: 'osrm' | 'straight-line'; distanceM: number; durationS: number | null;
    geometry: [number, number][]; generalized: boolean;
    alternatives: { distanceM: number; durationS: number | null; geometry: [number, number][] }[];
    liveTraffic: false; degraded: boolean; note?: string;
  };
  endpoints: {
    origin: { lat: number; lng: number; label: string | null; resolution: string };
    destination: { lat: number; lng: number; label: string | null; resolution: string };
    savedRouteId: string | null;
  };
  corridor: { radiusKm: number; findingsScanned: number };
  summary: { disruption: 'CLEAR' | 'MINOR' | 'SIGNIFICANT' | 'SEVERE'; activeFindings: number; bySeverity: { high: number; medium: number; low: number } };
  findings: Finding[];
  disclaimer: string;
}

const KIND_LABEL: Record<string, string> = {
  flooding: 'Flooding', road_closure: 'Road closure', protest: 'Protest',
  accident: 'Accident', security: 'Security alert', infrastructure: 'Infrastructure',
  traffic: 'Traffic', emergency: 'Emergency', weather: 'Weather',
  public_activity: 'Public event', environment: 'Environment', other: 'Report',
};

const SEVERITY_COLOR: Record<Finding['severity'], string> = {
  HIGH: '#ff5c5c', MEDIUM: '#ffb84d', LOW: '#7dc4ff',
};

const DISRUPTION: Record<Analysis['summary']['disruption'], { label: string; color: string; body: string }> = {
  CLEAR: { label: 'Route looks clear', color: '#4ade80', body: 'No relevant reports inside the corridor.' },
  MINOR: { label: 'Minor findings', color: '#7dc4ff', body: 'A few reports touch the corridor — worth a look.' },
  SIGNIFICANT: { label: 'Significant disruption', color: '#ffb84d', body: 'High-severity or multiple reports along the route.' },
  SEVERE: { label: 'Severe disruption', color: '#ff5c5c', body: 'A high-severity report sits directly on the route.' },
};

const SIGNAL_STYLE: Record<string, string> = {
  RESOLVED: '#4ade80', OUTDATED: '#9aa3b2', CONFLICTING: '#ffb84d',
};

const fmtDist = (m?: number | null) => {
  if (m == null) return '';
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)}m`;
  return `${m < 9500 ? (m / 1000).toFixed(1) : Math.round(m / 1000)}km`;
};
const fmtAge = (h: number | null) => {
  if (h == null) return '';
  if (h < 1) return `${Math.max(1, Math.round(h * 60))}m ago`;
  if (h < 24) return `${Math.round(h)}h ago`;
  return `${Math.round(h / 24)}d ago`;
};

/** Geo search hit → endpoint (countries are too coarse for routing). */
const hitToEndpoint = (h: GeoHit): RouteEndpoint | null => {
  if (h.type === 'LOCALITY') return { kind: 'locality', localityId: h.id, label: h.name };
  if (h.type === 'ADMIN_AREA') return { kind: 'adminArea', adminAreaId: h.id, label: h.name };
  if (h.type === 'LANDMARK') return { kind: 'landmark', landmarkId: h.id, label: h.name };
  return null;
};

/**
 * ROUTE INTELLIGENCE (CONNECT-09) — corridor analysis for a journey.
 * Endpoint pickers (named places / saved routes / explicit GPS only),
 * route line + incident markers on the map, classified findings with
 * verification signals, disruption rollup, alternatives when the
 * routing engine provides them. Never claims live traffic.
 */
export default function RoutesPage() {
  const { toast } = useToast();
  const router = useRouter();
  const [origin, setOrigin] = useState<RouteEndpoint | null>(null);
  const [destination, setDestination] = useState<RouteEndpoint | null>(null);
  const [corridorKm, setCorridorKm] = useState(2);
  const [savedRoutes, setSavedRoutes] = useState<SavedRoute[]>([]);
  const [routeId, setRouteId] = useState<string | null>(null);
  const [data, setData] = useState<Analysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<'origin' | 'destination' | null>(null);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [locating, setLocating] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saving, setSaving] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(!!getToken()), []);

  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ---- saved routes ------------------------------------------------- */
  const loadSaved = useCallback(async () => {
    const r = await api.get<{ items: SavedRoute[] }>('/v1/routes');
    if (r.ok && r.data) setSavedRoutes(r.data.items);
  }, []);
  useEffect(() => { if (signedIn) void loadSaved(); }, [signedIn, loadSaved]);

  /* ---- geo search --------------------------------------------------- */
  const onGeoQuery = useCallback((v: string) => {
    setGeoQuery(v);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (v.trim().length < 2) { setGeoHits([]); return; }
    searchTimer.current = setTimeout(async () => {
      const r = await api.get<{ items?: GeoHit[] } | GeoHit[]>(
        `/v1/geography/search?q=${encodeURIComponent(v.trim())}&limit=6`);
      const items = r.ok && r.data ? (Array.isArray(r.data) ? r.data : r.data.items ?? []) : [];
      setGeoHits(items.filter((h) => h.type !== 'COUNTRY'));
    }, 260);
  }, []);

  const applyHit = useCallback((h: GeoHit) => {
    const e = hitToEndpoint(h);
    if (!e || !picker) return;
    if (picker === 'origin') setOrigin(e); else setDestination(e);
    setRouteId(null); setPicker(null); setGeoQuery(''); setGeoHits([]);
  }, [picker]);

  const useMyLocation = useCallback(() => {
    if (!navigator.geolocation || !picker) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const e: RouteEndpoint = {
          kind: 'point', lat: pos.coords.latitude, lng: pos.coords.longitude,
          label: 'Your position',
        };
        if (picker === 'origin') setOrigin(e); else setDestination(e);
        setRouteId(null); setPicker(null); setLocating(false);
      },
      () => setLocating(false),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  }, [picker]);

  /* ---- analyze ------------------------------------------------------- */
  const analyze = useCallback(async (rid?: string) => {
    setLoading(true);
    setError(null);
    const body: Record<string, unknown> = { corridorKm };
    if (rid) body.routeId = rid;
    else {
      if (!origin || !destination) { setLoading(false); setError('Pick an origin and a destination first.'); return; }
      body.origin = origin; body.destination = destination;
    }
    const r = await api.post<Analysis>('/v1/routes/analyze', body);
    setLoading(false);
    if (!r.ok || !r.data) { setError(friendlyError(r.error, "Couldn't analyze the route — try again shortly.")); return; }
    setData(r.data);
  }, [origin, destination, corridorKm]);

  const pickSaved = useCallback((s: SavedRoute) => {
    setRouteId(s.id);
    setOrigin(null); setDestination(null);
    setCorridorKm(s.corridorKm);
    void analyze(s.id);
  }, [analyze]);

  /* ---- save route ---------------------------------------------------- */
  const saveRoute = useCallback(async () => {
    const e = data?.endpoints;
    if (!e || !saveName.trim() || saving) return;
    setSaving(true);
    const r = await api.post<SavedRoute>('/v1/routes', {
      name: saveName.trim(),
      originLabel: e.origin.label ?? undefined, destLabel: e.destination.label ?? undefined,
      originLat: e.origin.lat, originLng: e.origin.lng,
      destLat: e.destination.lat, destLng: e.destination.lng,
      corridorKm,
    });
    setSaving(false);
    if (r.ok) { setSaveName(''); toast('Route saved', 'success'); void loadSaved(); }
    else toast(friendlyError(r.error, "Couldn't save the route."), 'error');
  }, [data, saveName, saving, corridorKm, loadSaved, toast]);

  /* ---- map ----------------------------------------------------------- */
  useEffect(() => {
    if (!mapEl.current || !data) return;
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
          center: [data.endpoints.origin.lng, data.endpoints.origin.lat],
          zoom: 10,
          attributionControl: false,
        });
      } catch { return; }
      m.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
      m.on('load', () => {
        const empty = { type: 'FeatureCollection' as const, features: [] as GeoJSON.Feature[] };
        m.addSource('route', { type: 'geojson', data: empty });
        m.addSource('alts', { type: 'geojson', data: empty });
        m.addSource('findings', { type: 'geojson', data: empty });
        m.addLayer({
          id: 'corridor', type: 'line', source: 'route',
          paint: { 'line-color': '#4ea8ff', 'line-opacity': 0.14, 'line-width': 22 },
        });
        m.addLayer({
          id: 'alt-lines', type: 'line', source: 'alts',
          paint: { 'line-color': '#9aa3b2', 'line-opacity': 0.5, 'line-width': 2.5, 'line-dasharray': [2, 2] },
        });
        m.addLayer({
          id: 'route-line', type: 'line', source: 'route',
          paint: { 'line-color': '#4ea8ff', 'line-opacity': 0.9, 'line-width': 3.5 },
        });
        m.addLayer({
          id: 'endpoints', type: 'circle', source: 'route', filter: ['==', ['geometry-type'], 'Point'],
          paint: {
            'circle-radius': 6, 'circle-color': ['case', ['get', 'dest'], '#4ade80', '#4ea8ff'],
            'circle-stroke-width': 2, 'circle-stroke-color': '#0a0f1a',
          },
        });
        m.addLayer({
          id: 'markers', type: 'circle', source: 'findings',
          paint: {
            'circle-radius': ['case', ['==', ['get', 'proximity'], 'ON_ROUTE'], 7, 5],
            'circle-color': ['coalesce', ['get', 'color'], '#ffb84d'],
            'circle-opacity': 0.9, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#0a0f1a',
          },
        });
        m.on('click', 'markers', (e) => {
          const id = e.features?.[0]?.properties?.reportId as string | undefined;
          if (id) router.push(`/intel/${id}`);
        });
        m.on('mouseenter', 'markers', () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', 'markers', () => { m.getCanvas().style.cursor = ''; });
      });
      map.current = m;
    }
    const m = map.current;
    const paint = () => {
      const routeFeat: GeoJSON.Feature[] = [
        { type: 'Feature', geometry: { type: 'LineString', coordinates: data.route.geometry }, properties: {} },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [data.endpoints.origin.lng, data.endpoints.origin.lat] }, properties: { dest: false } },
        { type: 'Feature', geometry: { type: 'Point', coordinates: [data.endpoints.destination.lng, data.endpoints.destination.lat] }, properties: { dest: true } },
      ];
      (m.getSource('route') as maplibregl.GeoJSONSource | undefined)
        ?.setData({ type: 'FeatureCollection', features: routeFeat });
      (m.getSource('alts') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: data.route.alternatives.map((a) => ({
          type: 'Feature', geometry: { type: 'LineString', coordinates: a.geometry }, properties: {},
        })),
      });
      (m.getSource('findings') as maplibregl.GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: data.findings.map((f) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [f.location.lng, f.location.lat] },
          properties: {
            reportId: f.reportId, proximity: f.proximity,
            color: f.resolved || f.stale ? '#6b7280' : SEVERITY_COLOR[f.severity],
          },
        })),
      });
      const all = data.route.geometry;
      if (all.length > 1) {
        const lats = all.map((c) => c[1]); const lngs = all.map((c) => c[0]);
        m.fitBounds(
          [[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]],
          { padding: 48, duration: 400, maxZoom: 14 },
        );
      }
    };
    if (m.loaded()) paint();
    else m.once('load', paint);
  }, [data, router]);

  useEffect(() => () => { map.current?.remove(); map.current = null; }, []);

  /* ---- render helpers ------------------------------------------------- */
  const epLabel = (e: RouteEndpoint | null, fallback: string) =>
    e?.label ?? (e ? `${e.kind} endpoint` : fallback);
  const canAnalyze = routeId != null || (origin != null && destination != null);
  const d = data ? DISRUPTION[data.summary.disruption] : null;

  const EndpointBar = ({ which }: { which: 'origin' | 'destination' }) => {
    const e = which === 'origin' ? origin : destination;
    return (
      <button type="button" className="oi-around-anchor" onClick={() => setPicker(picker === which ? null : which)} aria-expanded={picker === which}>
        <IPin size={16} style={which === 'origin' ? { color: '#4ea8ff' } : { color: '#4ade80' }} />
        <span className="oi-around-anchor__name">
          {routeId ? 'Using saved route' : epLabel(e, which === 'origin' ? 'Origin' : 'Destination')}
        </span>
        {e && !routeId && <span className="oi-around-anchor__src">{e.kind === 'point' ? 'Your pin' : 'Named place'}</span>}
      </button>
    );
  };

  const FindingRow = ({ f }: { f: Finding }) => (
    <button type="button" className="oi-around-item" onClick={() => router.push(`/intel/${f.reportId}`)}>
      <span className="oi-around-item__dot" style={{ background: f.resolved || f.stale ? '#6b7280' : SEVERITY_COLOR[f.severity] }} aria-hidden="true" />
      <span className="oi-around-item__main">
        <span className="oi-around-item__title">
          {f.title ?? f.publicRef}
          <span className="oi-caption" style={{ marginLeft: 8 }}>{KIND_LABEL[f.kind] ?? f.kind}</span>
        </span>
        <span className="oi-caption oi-around-item__meta">
          {[f.location.locality ?? f.location.area, fmtDist(f.distanceFromRouteM) + ' off-route', fmtAge(f.ageHours)].filter(Boolean).join(' · ')}
        </span>
        <span className="oi-caption" style={{ fontStyle: 'italic' }}>{f.impactNote}</span>
      </span>
      <span className="oi-around-item__side">
        <VerificationBadge status={f.verificationStatus as VerificationStatus} compact />
        <span className="oi-caption" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          {f.signals.filter((s) => SIGNAL_STYLE[s]).map((s) => (
            <span key={s} style={{ color: SIGNAL_STYLE[s] }}>{s.toLowerCase()}</span>
          ))}
          {f.independentReports > 0 && <><ICheck size={11} style={inlineIcon} /> {f.independentReports}</>}
        </span>
        <IChevronRight size={14} style={{ color: 'var(--oi-text-tertiary)' }} />
      </span>
    </button>
  );

  return (
    <ScreenStub
      title="Route Intelligence"
      purpose="Reports along your journey — verified, corroborated and unverified, kept clearly separate. Not live traffic."
    >
      <Hint id="routes-intro">
        Pick an origin and destination (or a saved route) to sweep the corridor for reports. Precise GPS is only used if you choose "Use my location".
      </Hint>

      {/* ---- saved routes ---- */}
      {savedRoutes.length > 0 && (
        <div className="oi-strip" style={{ display: 'flex', gap: 8, overflowX: 'auto', marginBottom: 'var(--oi-space-3)' }}>
          {savedRoutes.map((s) => (
            <button key={s.id} type="button"
              className={`oi-nav-pill${routeId === s.id ? ' active' : ''}`}
              onClick={() => pickSaved(s)}>
              <IMap size={13} style={inlineIcon} /> {s.name}
            </button>
          ))}
        </div>
      )}

      {/* ---- endpoint bar ---- */}
      <div className="oi-around-bar" style={{ position: 'relative' }}>
        <EndpointBar which="origin" />
        <span className="oi-caption" aria-hidden="true">→</span>
        <EndpointBar which="destination" />
        <label className="oi-around-radius">
          {corridorKm}km corridor
          <input type="range" min={0.5} max={15} step={0.5} value={corridorKm}
            onChange={(e) => setCorridorKm(Number(e.target.value))}
            aria-label="Corridor width in kilometres" />
        </label>
        <div className="oi-around-bar__actions">
          <Button variant="primary" size="sm" onClick={() => void analyze(routeId ?? undefined)} disabled={!canAnalyze || loading}>
            {loading ? 'Analyzing…' : 'Analyze route'}
          </Button>
        </div>
      </div>

      {/* ---- endpoint picker popover ---- */}
      {picker && (
        <div className="oi-around-picker oi-surface">
          <div className="oi-search" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <ISearch size={15} style={{ color: 'var(--oi-text-tertiary)', flex: 'none' }} />
            <input
              autoFocus value={geoQuery} onChange={(e) => onGeoQuery(e.target.value)}
              placeholder={picker === 'origin' ? 'Where does the trip start?' : 'Where does it end?'}
              aria-label="Search for a place" />
            <Button variant="secondary" size="sm" onClick={useMyLocation} disabled={locating} iconLeft={<ILocate size={14} />}>
              {locating ? 'Locating…' : 'My location'}
            </Button>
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
            Named places route via their recorded centroid — no GPS needed.
          </p>
        </div>
      )}

      {error && <EmptyState icon={<IBell size={30} />} title="Couldn't analyze the route" body={error}
        action={{ label: 'Retry', onPress: () => void analyze(routeId ?? undefined) }} />}

      {!signedIn && !error && (
        <EmptyState icon={<IMap size={30} />} title="Sign in for route intelligence"
          body="Route corridors read your saved locations and reports — that needs an account."
          action={{ label: 'Sign in', onPress: () => router.push('/auth/login') }} />
      )}

      {loading && !data && <LoadingNote label="Sweeping the corridor for reports…" />}

      {data && d && (
        <>
          {/* ---- disruption summary ---- */}
          <div className="oi-card" style={{ borderLeft: `3px solid ${d.color}`, marginBottom: 'var(--oi-space-3)' }}>
            <div className="oi-row" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <p className="oi-body-sm" style={{ fontWeight: 700, color: d.color }}>{d.label}</p>
                <p className="oi-caption">{d.body}</p>
              </div>
              <div className="oi-row" style={{ gap: 14 }}>
                <span className="oi-caption"><strong>{data.summary.activeFindings}</strong> active</span>
                {data.summary.bySeverity.high > 0 && <span className="oi-caption" style={{ color: SEVERITY_COLOR.HIGH }}><strong>{data.summary.bySeverity.high}</strong> high</span>}
                {data.summary.bySeverity.medium > 0 && <span className="oi-caption" style={{ color: SEVERITY_COLOR.MEDIUM }}><strong>{data.summary.bySeverity.medium}</strong> medium</span>}
                <span className="oi-caption">{fmtDist(data.route.distanceM)} · corridor ±{data.corridor.radiusKm}km</span>
              </div>
            </div>
            <p className="oi-caption" style={{ marginTop: 6, opacity: 0.8 }}>
              {data.route.provider === 'osrm'
                ? `Route geometry from OSRM${data.route.durationS ? ` · ~${Math.round(data.route.durationS / 60)}min` : ''}. `
                : 'Straight-line corridor estimate — no routing engine configured. '}
              {data.route.degraded ? 'Routing engine unreachable — geometry estimated. ' : ''}
              {data.route.generalized ? 'Geometry generalized (~100m). ' : ''}
              {data.disclaimer}
            </p>
          </div>

          <div className="oi-around-grid oi-swap" key={data.endpoints.savedRouteId ?? 'adhoc'}>
            {/* ---- findings ---- */}
            <div className="oi-stack" style={{ gap: 'var(--oi-space-4)', minWidth: 0 }}>
              {data.findings.length === 0 ? (
                <EmptyState icon={<IMap size={30} />} title="Nothing along this route"
                  body={`No reports inside a ${data.corridor.radiusKm}km corridor. Try widening it.`} />
              ) : (
                <section aria-label="Reports along the route">
                  <h3 className="oi-around-h oi-around-h--incident">Along the route</h3>
                  <div className="oi-around-list">
                    {data.findings.map((f) => <FindingRow key={f.reportId} f={f} />)}
                  </div>
                </section>
              )}
            </div>

            {/* ---- rail ---- */}
            <aside className="oi-around-rail">
              <div ref={mapEl} className="oi-around-map" aria-label="Route map" />

              <div className="oi-card oi-around-card">
                <p className="oi-overline">Endpoints</p>
                <p className="oi-body-sm" style={{ margin: '4px 0' }}>
                  <IPin size={13} style={{ ...inlineIcon, color: '#4ea8ff' }} /> {data.endpoints.origin.label ?? 'Origin'}
                </p>
                <p className="oi-body-sm" style={{ margin: '4px 0' }}>
                  <IPin size={13} style={{ ...inlineIcon, color: '#4ade80' }} /> {data.endpoints.destination.label ?? 'Destination'}
                </p>
                {signedIn && (
                  <div className="oi-search" style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                    <input value={saveName} onChange={(e) => setSaveName(e.target.value)}
                      placeholder="Save this route as…" aria-label="Route name" maxLength={120} />
                    <Button variant="secondary" size="sm" onClick={() => void saveRoute()} disabled={saveName.trim().length < 2 || saving}>
                      {saving ? '…' : 'Save'}
                    </Button>
                  </div>
                )}
              </div>

              {data.route.alternatives.length > 0 && (
                <div className="oi-card oi-around-card">
                  <p className="oi-overline">Alternatives</p>
                  <div className="oi-stack" style={{ gap: 2 }}>
                    {data.route.alternatives.map((a, i) => (
                      <div key={i} className="oi-row" style={{ justifyContent: 'space-between' }}>
                        <span className="oi-body-sm">Route {i + 2} (dashed)</span>
                        <span className="oi-caption">
                          {fmtDist(a.distanceM)}{a.durationS ? ` · ~${Math.round(a.durationS / 60)}min` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
        </>
      )}

      {!data && !loading && !error && signedIn && savedRoutes.length === 0 && (
        <EmptyState
          icon={<IMap size={30} />}
          title="Check a journey"
          body="Pick two places and see what's reported along the route — flooding, closures, protests, accidents, security alerts."
        />
      )}
    </ScreenStub>
  );
}
