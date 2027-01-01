'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { FilterChip } from '@our-intel/ui';
import { categoryColor } from '@our-intel/design-tokens';
import type { CategoryKey } from '@our-intel/design-tokens';
import { ScreenStub } from '../../../components/screen-stub';
import { Hint } from '../../../components/plain-ux';
import { api } from '../../../lib/api';
import { markExplored } from '../../../lib/learn';
import { perf } from '../../../lib/perf';
import { ISearch } from '../../../components/icons';
import { ICheck, IX, inlineIcon } from '../../../components/icons';

/**
 * Basemap: CARTO Dark Matter raster tiles for the dark intelligence theme.
 * Free with attribution, OSM-derived, designed for data overlays — roads
 * and labels stay readable. Env override + OSM fallback documented in
 * docs/MAP-PROVIDERS.md.
 */
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL
  ?? 'https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png';
const ATTRIBUTION = '© OpenStreetMap contributors © CARTO';
const LITE_KEY = 'oi-map-lite';

interface MarkerItem {
  id: string; public_ref: string; title: string | null; description: string;
  verification_status: string; incident_status: string | null;
  category_key: CategoryKey | null; category_label: string | null;
  country_iso2: string | null; area_name: string | null; locality_name: string | null;
  country_id: string | null; admin_area_id: string | null; locality_id: string | null;
  lng: number; lat: number; published_at: string | null;
}
interface ClusterItem {
  cell_lng: number; cell_lat: number; count: number;
  verified_count: number; developing_count: number; top_category_key: CategoryKey | null;
}
interface HotspotItem extends ClusterItem {
  report_count: number; confirmed_count: number;
  country_iso2: string | null; area_name: string | null;
}
interface GeoHit {
  type: 'COUNTRY' | 'ADMIN_AREA' | 'LOCALITY' | 'LANDMARK';
  id: string; name: string; path: string[]; population: number | null;
}
interface Preview { item: MarkerItem; lng: number; lat: number; x: number; y: number }

const TIMEFRAMES = [
  { key: '24h', label: '24h', hours: 24 },
  { key: '7d', label: '7 days', hours: 24 * 7 },
  { key: '30d', label: '30 days', hours: 24 * 30 },
  { key: 'all', label: 'All time', hours: 0 },
];

const GEO_ZOOM: Record<GeoHit['type'], number> = {
  COUNTRY: 4.5, ADMIN_AREA: 7, LOCALITY: 11, LANDMARK: 13,
};
const GEO_PARAM: Record<GeoHit['type'], string> = {
  COUNTRY: 'countryId', ADMIN_AREA: 'adminAreaId', LOCALITY: 'localityId', LANDMARK: 'landmarkId',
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

const isRinged = (status: string | null) =>
  status === 'ESCALATING' || status === 'DEVELOPING' || status === 'ACTIVE';

/**
 * Intel map — MapLibre over dark CARTO tiles with server-side clustering.
 * Floating glass control panel (collapsible advanced filters), floating
 * geo search (explore without sharing GPS), glass marker preview, density
 * heatmap labelled as report volume, hotspot panel, and a persisted
 * lite mode that strips decorative layers + animations for low-end
 * devices / reduced motion.
 */
export default function MapPage() {
  const router = useRouter();
  const mapRef = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const pulseRaf = useRef(0);

  const [categories, setCategories] = useState<Array<{ id: string; key: string; label: string }>>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [developingOnly, setDevelopingOnly] = useState(false);
  const [timeframe, setTimeframe] = useState('all');
  const [densityOn, setDensityOn] = useState(false);
  const [hotspots, setHotspots] = useState<HotspotItem[]>([]);
  const [showHotspots, setShowHotspots] = useState(true);
  const [mode, setMode] = useState<'markers' | 'clusters'>('clusters');
  const [lite, setLite] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [geoQuery, setGeoQuery] = useState('');
  const [geoHits, setGeoHits] = useState<GeoHit[]>([]);
  const [mapFailed, setMapFailed] = useState(false);
  const liteRef = useRef(lite);

  useEffect(() => {
    markExplored('map');

    perf.install();
    const saved = typeof window !== 'undefined' && localStorage.getItem(LITE_KEY) === '1';
    const reduced = typeof window !== 'undefined'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const initial = saved || reduced || perf.mapLite; // Lite profile forces lite map
    setLite(initial);
    liteRef.current = initial;
  }, []);

  const toggleLite = useCallback(() => {
    setLite((v) => {
      const next = !v;
      liteRef.current = next;
      localStorage.setItem(LITE_KEY, next ? '1' : '0');
      return next;
    });
  }, []);

  const filters = useCallback(() => {
    const p = new URLSearchParams();
    if (categoryId) p.set('categoryId', categoryId);
    if (verifiedOnly) p.set('verification', 'VERIFIED');
    if (developingOnly) p.set('incidentStatus', 'DEVELOPING');
    const tf = TIMEFRAMES.find((t) => t.key === timeframe);
    if (tf?.hours) p.set('since', new Date(Date.now() - tf.hours * 3600e3).toISOString());
    return p;
  }, [categoryId, verifiedOnly, developingOnly, timeframe]);

  const refresh = useCallback(async () => {
    const m = map.current;
    if (!m) return;
    const b = m.getBounds();
    const zoom = m.getZoom();
    const p = filters();
    p.set('minLng', String(b.getWest())); p.set('minLat', String(b.getSouth()));
    p.set('maxLng', String(b.getEast())); p.set('maxLat', String(b.getNorth()));
    p.set('zoom', String(Math.floor(zoom)));

    const [markers, density, hot] = await Promise.all([
      api.get<{ type: 'markers' | 'clusters'; items: (MarkerItem | ClusterItem)[] }>(
        `/v1/map/markers?${p}`),
      densityOn && !liteRef.current
        ? api.get<ClusterItem[]>(`/v1/map/density?${p}`)
        : Promise.resolve(null),
      liteRef.current ? Promise.resolve(null) : api.get<HotspotItem[]>(`/v1/map/hotspots?${p}`),
    ]);

    if (markers.ok && markers.data) {
      setMode(markers.data.type);
      const feats: GeoJSON.Feature[] =
        markers.data.type === 'clusters'
          ? (markers.data.items as ClusterItem[]).map((c) => ({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [c.cell_lng, c.cell_lat] },
              properties: {
                cluster: true, count: c.count,
                verified: c.verified_count, developing: c.developing_count,
                color: categoryColor(c.top_category_key ?? 'general'),
              },
            }))
          : (markers.data.items as MarkerItem[]).map((r) => ({
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [r.lng, r.lat] },
              properties: {
                cluster: false, ...r,
                color: categoryColor(r.category_key ?? 'general'),
                ring: isRinged(r.incident_status),
              },
            }));
      const dFeats: GeoJSON.Feature[] = (density?.ok && density.data ? density.data : []).map((c) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c.cell_lng, c.cell_lat] },
        properties: { count: c.count },
      }));
      (m.getSource('intel') as maplibregl.GeoJSONSource)?.setData({ type: 'FeatureCollection', features: feats });
      (m.getSource('density') as maplibregl.GeoJSONSource)?.setData({ type: 'FeatureCollection', features: dFeats });
      setPreview((pv) => {
        if (!pv) return pv;
        const still = feats.some((f) => (f.properties as { id?: string }).id === pv.item.id);
        return still ? pv : null;
      });
    }
    setHotspots(hot?.ok && hot.data ? (hot.data as HotspotItem[]) : []);
  }, [filters, densityOn]);

  // ---- map boot ----------------------------------------------------------
  useEffect(() => {
    if (!mapRef.current || map.current) return;
    let m: maplibregl.Map;
    try {
      m = new maplibregl.Map({
      container: mapRef.current,
      style: {
        version: 8,
        sources: {
          base: { type: 'raster', tiles: [TILE_URL], tileSize: 256, attribution: ATTRIBUTION },
        },
        layers: [{ id: 'base', type: 'raster', source: 'base' }],
      },
      center: [3.3792, 6.5244], // Lagos — primary seed geography
      zoom: 4,
      attributionControl: false,
      });
    } catch {
      setMapFailed(true);
      return;
    }
    m.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'bottom-right');
    map.current = m;

    m.on('load', () => {
      m.addSource('density', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addSource('intel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

      // Density heatmap — report VOLUME shading only; never a severity claim.
      m.addLayer({
        id: 'density', type: 'heatmap', source: 'density',
        paint: {
          'heatmap-weight': ['interpolate', ['linear'], ['get', 'count'], 1, 0.15, 60, 1],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, 0.7, 9, 1.6],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, 14, 9, 42],
          'heatmap-opacity': 0.65,
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.25, 'rgba(84,214,200,0.28)',
            0.55, 'rgba(57,167,255,0.42)',
            0.8, 'rgba(124,92,255,0.5)',
            1, 'rgba(180,120,255,0.6)',
          ],
        },
      });

      // Clusters — count-scaled circles in the dominant category color,
      // amber ring when the cell contains developing situations.
      m.addLayer({
        id: 'clusters', type: 'circle', source: 'intel',
        filter: ['==', ['get', 'cluster'], true],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 2, 15, 10, 20, 50, 28, 200, 38],
          'circle-color': ['coalesce', ['get', 'color'], '#888'],
          'circle-opacity': 0.82,
          'circle-stroke-color': [
            'case', ['>', ['get', 'developing'], 0], '#f4b84a', 'rgba(4,8,14,0.6)'],
          'circle-stroke-opacity': 0.9, 'circle-stroke-width': 2,
        },
      });
      m.addLayer({
        id: 'cluster-count', type: 'symbol', source: 'intel',
        filter: ['==', ['get', 'cluster'], true],
        layout: { 'text-field': ['get', 'count'], 'text-size': 13 },
        paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(4,8,14,0.8)', 'text-halo-width': 1.5 },
      });

      // Individual markers — category fill, white halo, halo ring for
      // developing/active situations only.
      m.addLayer({
        id: 'markers', type: 'circle', source: 'intel',
        filter: ['==', ['get', 'cluster'], false],
        paint: {
          'circle-radius': 8,
          'circle-color': ['coalesce', ['get', 'color'], '#888'],
          'circle-stroke-color': 'rgba(244,247,251,0.95)', 'circle-stroke-width': 2,
        },
      });
      m.addLayer({
        id: 'marker-ring', type: 'circle', source: 'intel',
        filter: ['all', ['==', ['get', 'cluster'], false], ['==', ['get', 'ring'], true]],
        paint: {
          'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': '#f4b84a', 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.8,
        },
      });
      // Gentle pulse — a second ring driven by rAF paint updates, only for
      // ringed (active/developing) markers. Disabled in lite mode and under
      // prefers-reduced-motion (the loop simply never starts).
      m.addLayer({
        id: 'marker-pulse', type: 'circle', source: 'intel',
        filter: ['all', ['==', ['get', 'cluster'], false], ['==', ['get', 'ring'], true]],
        paint: {
          'circle-radius': 14, 'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': '#f4b84a', 'circle-stroke-width': 1.5, 'circle-stroke-opacity': 0.5,
        },
      });

      const pulse = (t: number) => {
        if (liteRef.current || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          pulseRaf.current = 0;
          return;
        }
        const wave = (Math.sin(t / 900) + 1) / 2; // 0..1, ~5.7s period
        m.setPaintProperty('marker-pulse', 'circle-radius', 12 + wave * 8);
        m.setPaintProperty('marker-pulse', 'circle-stroke-opacity', 0.55 * (1 - wave));
        pulseRaf.current = requestAnimationFrame(pulse);
      };
      pulseRaf.current = requestAnimationFrame(pulse);

      m.on('click', 'clusters', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        const target = { center: [lng, lat] as [number, number], zoom: Math.min(m.getZoom() + 2.5, 12) };
        if (liteRef.current) m.jumpTo(target); else m.easeTo(target);
      });
      m.on('click', 'markers', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as unknown as MarkerItem;
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        if (!liteRef.current) m.easeTo({ center: [lng, lat], duration: 300 });
        const pt = m.project([lng, lat]);
        setPreview({ item: p, lng, lat, x: pt.x, y: pt.y });
      });
      m.on('click', (e) => {
        const hits = m.queryRenderedFeatures(e.point, { layers: ['markers', 'clusters'] });
        if (!hits.length) setPreview(null);
      });
      m.on('move', () => {
        setPreview((pv) => {
          if (!pv) return pv;
          const pt = m.project([pv.lng, pv.lat]);
          return { ...pv, x: pt.x, y: pt.y };
        });
      });
      for (const layer of ['clusters', 'markers']) {
        m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
      }
      void refresh();
    });
    m.on('moveend', () => void refresh());
    return () => { cancelAnimationFrame(pulseRaf.current); m.remove(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void refresh(); }, [filters, refresh]);
  useEffect(() => { void refresh(); }, [densityOn, lite]); // eslint-disable-line react-hooks/exhaustive-deps

  // Categories + geo search
  useEffect(() => {
    void api.get<{ items?: Array<{ id: string; key: string; label: string }> } | Array<{ id: string; key: string; label: string }>>('/v1/categories')
      .then((r) => {
        const rows = Array.isArray(r.data) ? r.data : (r.data?.items ?? []);
        if (r.ok) setCategories(rows);
      });
  }, []);

  useEffect(() => {
    if (geoQuery.trim().length < 2) { setGeoHits([]); return; }
    const t = setTimeout(() => {
      void api.get<GeoHit[]>(`/v1/geography/search?q=${encodeURIComponent(geoQuery.trim())}`)
        .then((r) => { if (r.ok) setGeoHits(Array.isArray(r.data) ? r.data : []); });
    }, 250);
    return () => clearTimeout(t);
  }, [geoQuery]);

  const flyTo = useCallback(async (hit: GeoHit) => {
    setGeoHits([]); setGeoQuery(hit.name);
    const res = await api.get<{ lng: number; lat: number }>(
      `/v1/geography/representative-point?${GEO_PARAM[hit.type]}=${hit.id}`);
    const m = map.current;
    if (!res.ok || !res.data || !m) return;
    const target = { center: [res.data.lng, res.data.lat] as [number, number], zoom: GEO_ZOOM[hit.type] };
    if (liteRef.current) m.jumpTo(target); else m.flyTo({ ...target, duration: 1400 });
  }, []);

  const follow = useCallback((type: string, id: string) => {
    void api.post(`/v1/social/geo/${type}/${id}/follow`);
  }, []);

  const activeFilterCount = (categoryId ? 1 : 0) + (verifiedOnly ? 1 : 0)
    + (developingOnly ? 1 : 0) + (timeframe !== 'all' ? 1 : 0) + (densityOn ? 1 : 0);

  return (
    <ScreenStub title="Map" purpose="What's happening across the map — tap a marker to peek.">
      <Hint id="map-tap">Tap a marker to see what&rsquo;s happening there. Use the search to explore any place — no GPS needed.</Hint>
      <div className="map-stage">
        <div ref={mapRef} className="map-canvas" />
        {!lite && <div className="map-vignette" aria-hidden="true" />}
        {mapFailed && (
          <div className="map-fallback oi-glass oi-glass--secondary">
            <p style={{ fontWeight: 600 }}>Interactive map unavailable</p>
            <p className="oi-caption" style={{ margin: '6px 0 0' }}>
              This device or browser can&rsquo;t create a WebGL context. The feed
              and search still carry every report — try Intel Feed or
              Trends for the same intelligence.
            </p>
          </div>
        )}

        {/* Floating geo search — explore any place without sharing GPS */}
        <div className="map-search oi-glass oi-glass--floating">
          <span aria-hidden="true"><ISearch size={16} /></span>
          <input
            value={geoQuery}
            onChange={(e) => setGeoQuery(e.target.value)}
            placeholder="Explore a country, region, city…"
            aria-label="Search for a place"
          />
          {geoQuery && (
            <button aria-label="Clear" onClick={() => { setGeoQuery(''); setGeoHits([]); }}><IX size={13} /></button>
          )}
          {geoHits.length > 0 && (
            <div className="map-search__results" role="listbox">
              {geoHits.slice(0, 8).map((h) => (
                <button key={`${h.type}-${h.id}`} role="option" aria-selected={false}
                  onClick={() => void flyTo(h)}>
                  <span className="map-search__name">{h.name}</span>
                  <span className="map-search__path">
                    {h.type.toLowerCase().replace('_', ' ')}{h.path.length ? ' · ' + h.path.join(' › ') : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Floating control panel — collapsible advanced filters */}
        <div className="map-controls oi-glass oi-glass--floating">
          <button className="map-controls__head" onClick={() => setPanelOpen((v) => !v)}
            aria-expanded={panelOpen}>
            <span>⚙ Filters{activeFilterCount > 0 ? ` · ${activeFilterCount}` : ''}</span>
            <span aria-hidden="true">{panelOpen ? '▾' : '▸'}</span>
          </button>
          {panelOpen && (
            <div className="map-controls__body">
              <div className="map-controls__group">
                <div className="map-controls__label">Category</div>
                <div className="oi-row" style={{ gap: 6 }}>
                  <FilterChip active={!categoryId} onClick={() => setCategoryId(null)}>All</FilterChip>
                  {categories.slice(0, 8).map((c) => (
                    <FilterChip key={c.id} active={categoryId === c.id}
                      onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}>
                      {c.label}
                    </FilterChip>
                  ))}
                </div>
              </div>
              <div className="map-controls__group">
                <div className="map-controls__label">Time period</div>
                <div className="oi-row" style={{ gap: 6 }}>
                  {TIMEFRAMES.map((t) => (
                    <FilterChip key={t.key} active={timeframe === t.key}
                      onClick={() => setTimeframe(t.key)}>{t.label}</FilterChip>
                  ))}
                </div>
              </div>
              <div className="map-controls__group">
                <div className="map-controls__label">Status</div>
                <div className="oi-row" style={{ gap: 6 }}>
                  <FilterChip active={verifiedOnly} onClick={() => setVerifiedOnly(!verifiedOnly)}>Verified only</FilterChip>
                  <FilterChip active={developingOnly} onClick={() => setDevelopingOnly(!developingOnly)}>Developing</FilterChip>
                </div>
              </div>
              <div className="map-controls__group">
                <div className="map-controls__label">Layers</div>
                <div className="oi-row" style={{ gap: 6 }}>
                  <FilterChip active={densityOn} onClick={() => setDensityOn(!densityOn)}>
                    Report density
                  </FilterChip>
                  <FilterChip active={showHotspots} onClick={() => setShowHotspots(!showHotspots)}>
                    Hotspots
                  </FilterChip>
                </div>
                <p className="oi-caption" style={{ margin: '6px 0 0', opacity: 0.7 }}>
                  Density shows report volume — never confirmed severity.
                </p>
              </div>
              <div className="map-controls__group">
                <div className="map-controls__label">Performance</div>
                <div className="oi-row" style={{ gap: 6 }}>
                  <FilterChip active={lite} onClick={toggleLite}>Lite mode</FilterChip>
                </div>
                <p className="oi-caption" style={{ margin: '6px 0 0', opacity: 0.7 }}>
                  Lite: no pulse animation, no density/hotspot fetch, instant camera.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Hotspots — report volume, kept visually separate from severity */}
        {!lite && showHotspots && hotspots.length > 0 && (
          <div className="oi-glass oi-glass--floating map-hotspots">
            <div className="oi-caption" style={{ fontWeight: 700, marginBottom: 6 }}>
              Hotspots <span title="Report volume — not confirmed severity" style={{ opacity: .7 }}>ⓘ volume</span>
            </div>
            {hotspots.slice(0, 5).map((h, i) => (
              <div key={i} className="oi-caption" style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', gap: 12 }}>
                <span>
                  {flagEmoji(h.country_iso2)} {h.area_name ?? h.country_iso2 ?? 'Unknown'} · {h.report_count} reports
                </span>
                <span title="Confirmed/verified — separate from volume" style={{ color: 'var(--oi-accent-primary)' }}>
                  {h.confirmed_count > 0 ? <>{h.confirmed_count}<ICheck size={11} style={inlineIcon} /></> : `${h.verified_count} verified`}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Floating glass marker preview */}
        {preview && (
          <div
            className="oi-glass oi-glass--floating map-preview"
            style={{ left: preview.x, top: preview.y }}
            role="dialog" aria-label="Report preview"
          >
            <div className="map-preview__geo">
              {flagEmoji(preview.item.country_iso2)} {preview.item.country_iso2 ?? ''}
              {preview.item.area_name ? ` · ${preview.item.area_name}` : ''}
              {preview.item.locality_name ? ` · ${preview.item.locality_name}` : ''}
            </div>
            {preview.item.category_label && (
              <span className="map-preview__cat"
                style={{ borderColor: `${categoryColor(preview.item.category_key ?? 'general')}66`,
                  color: categoryColor(preview.item.category_key ?? 'general') }}>
                {preview.item.category_label}
              </span>
            )}
            {preview.item.title && <div className="map-preview__title">{preview.item.title}</div>}
            <p className="map-preview__desc">{preview.item.description}</p>
            <div className="map-preview__meta">
              <span className={`oi-badge oi-badge--${preview.item.verification_status === 'FALSE_OR_RETRACTED' ? 'false' : preview.item.verification_status.toLowerCase()}`}>
                {preview.item.verification_status}
              </span>
              {preview.item.incident_status && <span>{preview.item.incident_status}</span>}
              {preview.item.published_at && <span>{relTime(preview.item.published_at)}</span>}
            </div>
            <div className="map-preview__row">
              <button className="map-preview__open"
                onClick={() => router.push(`/intel/${preview.item.id}`)}>
                Open Intel →
              </button>
              {preview.item.locality_id && (
                <button className="map-preview__follow"
                  onClick={() => follow('LOCALITY', preview.item.locality_id!)}>
                  Follow area
                </button>
              )}
              <button className="map-preview__close" aria-label="Close"
                onClick={() => setPreview(null)}><IX size={13} /></button>
            </div>
          </div>
        )}
      </div>

      <p className="oi-caption" style={{ opacity: 0.75 }}>
        {mode === 'clusters' ? 'Zoom in for individual reports — ' : ''}
        Marker color = category · amber ring = developing situation · density and hotspots show
        report volume, never severity. {ATTRIBUTION}
      </p>
    </ScreenStub>
  );
}
