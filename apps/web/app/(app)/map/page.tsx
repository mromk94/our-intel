'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { FilterChip } from '@our-intel/ui';
import { categoryColor } from '@our-intel/design-tokens';
import type { CategoryKey } from '@our-intel/design-tokens';
import { ScreenStub } from '../../../components/screen-stub';
import { api } from '../../../lib/api';

/** OSM raster tiles for dev — provider/licensing in docs/MAP-PROVIDERS.md. */
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATTRIBUTION = '© OpenStreetMap contributors';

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

const TIMEFRAMES = [
  { key: '24h', label: '24h', hours: 24 },
  { key: '7d', label: '7 days', hours: 24 * 7 },
  { key: '30d', label: '30 days', hours: 24 * 30 },
  { key: 'all', label: 'All time', hours: 0 },
];

const flagEmoji = (iso2?: string | null) =>
  iso2 ? String.fromCodePoint(...[...iso2.toUpperCase()].map((c) => 127397 + c.charCodeAt(0))) : '';

/**
 * Intel map — MapLibre + server-side clustering. The API returns cluster
 * cells below zoom 10 and raw markers above; all filtering is server-side
 * spatial SQL (bbox + status + time + category + diplomatic scoping).
 */
export default function MapPage() {
  const mapRef = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const popup = useRef<maplibregl.Popup | null>(null);

  const [categories, setCategories] = useState<Array<{ id: string; key: string; label: string }>>([]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [developingOnly, setDevelopingOnly] = useState(false);
  const [timeframe, setTimeframe] = useState('all');
  const [densityOn, setDensityOn] = useState(false);
  const [hotspots, setHotspots] = useState<HotspotItem[]>([]);
  const [mode, setMode] = useState<'markers' | 'clusters'>('clusters');

  const filters = useCallback(() => {
    const p = new URLSearchParams();
    if (categoryId) p.set('categoryId', categoryId);
    if (verifiedOnly) p.set('verification', 'VERIFIED');
    if (developingOnly) p.set('incidentStatus', 'DEVELOPING');
    const tf = TIMEFRAMES.find((t) => t.key === timeframe);
    if (tf?.hours) p.set('since', new Date(Date.now() - tf.hours * 3600e3).toISOString());
    return p;
  }, [categoryId, verifiedOnly, developingOnly, timeframe]);

  const setSource = useCallback((data: GeoJSON.FeatureCollection, density: GeoJSON.FeatureCollection) => {
    const m = map.current;
    if (!m) return;
    (m.getSource('intel') as maplibregl.GeoJSONSource)?.setData(data);
    (m.getSource('density') as maplibregl.GeoJSONSource)?.setData(density);
  }, []);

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
      densityOn ? api.get<ClusterItem[]>(`/v1/map/density?${p}`) : Promise.resolve(null),
      api.get<HotspotItem[]>(`/v1/map/hotspots?${p}`),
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
                ring: r.incident_status === 'ESCALATING' || r.incident_status === 'DEVELOPING',
              },
            }));
      const dFeats: GeoJSON.Feature[] = (density?.ok && density.data ? density.data : []).map((c) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [c.cell_lng, c.cell_lat] },
        properties: { count: c.count },
      }));
      setSource({ type: 'FeatureCollection', features: feats },
        { type: 'FeatureCollection', features: dFeats });
    }
    if (hot.ok && hot.data) setHotspots(hot.data as HotspotItem[]);
  }, [filters, densityOn, setSource]);

  // ---- map boot ----------------------------------------------------------
  useEffect(() => {
    if (!mapRef.current || map.current) return;
    const m = new maplibregl.Map({
      container: mapRef.current,
      style: {
        version: 8,
        sources: {
          osm: { type: 'raster', tiles: [TILE_URL], tileSize: 256, attribution: ATTRIBUTION },
        },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
      center: [3.3792, 6.5244], // Lagos — primary seed geography
      zoom: 4,
      attributionControl: false,
    });
    m.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
    m.addControl(new maplibregl.NavigationControl(), 'top-right');
    m.addControl(new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true } }), 'top-right');
    map.current = m;

    m.on('load', () => {
      m.addSource('density', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addSource('intel', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

      // Density — report VOLUME shading only; never a severity claim.
      m.addLayer({
        id: 'density', type: 'circle', source: 'density',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 14, 50, 44],
          'circle-color': '#3b82f6', 'circle-opacity': 0.18,
          'circle-stroke-color': '#3b82f6', 'circle-stroke-opacity': 0.35, 'circle-stroke-width': 1,
        },
      });

      // Clusters — count-scaled circles in the dominant category color.
      m.addLayer({
        id: 'clusters', type: 'circle', source: 'intel',
        filter: ['==', ['get', 'cluster'], true],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 2, 15, 10, 20, 50, 28, 200, 38],
          'circle-color': ['coalesce', ['get', 'color'], '#888'],
          'circle-opacity': 0.85,
          'circle-stroke-color': '#000', 'circle-stroke-opacity': 0.4, 'circle-stroke-width': 1.5,
        },
      });
      m.addLayer({
        id: 'cluster-count', type: 'symbol', source: 'intel',
        filter: ['==', ['get', 'cluster'], true],
        layout: { 'text-field': ['get', 'count'], 'text-size': 13 },
        paint: { 'text-color': '#fff', 'text-halo-color': '#000', 'text-halo-width': 1 },
      });

      // Individual markers — category fill, incident ring for developing.
      m.addLayer({
        id: 'markers', type: 'circle', source: 'intel',
        filter: ['==', ['get', 'cluster'], false],
        paint: {
          'circle-radius': 8,
          'circle-color': ['coalesce', ['get', 'color'], '#888'],
          'circle-stroke-color': '#fff', 'circle-stroke-width': 2,
        },
      });
      m.addLayer({
        id: 'marker-ring', type: 'circle', source: 'intel',
        filter: ['all', ['==', ['get', 'cluster'], false], ['==', ['get', 'ring'], true]],
        paint: {
          'circle-radius': 12, 'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-color': '#f59e0b', 'circle-stroke-width': 2, 'circle-stroke-opacity': 0.8,
        },
      });

      m.on('click', 'clusters', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        m.easeTo({ center: [lng, lat], zoom: Math.min(m.getZoom() + 2.5, 12) });
      });
      m.on('click', 'markers', (e) => {
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as unknown as MarkerItem & { color: string };
        const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
        popup.current?.remove();
        popup.current = new maplibregl.Popup({ closeButton: true, maxWidth: '300px' })
          .setLngLat([lng, lat])
          .setHTML(`
            <div style="font:13px/1.45 system-ui;color:#111">
              <div style="font-weight:600;margin-bottom:2px">${flagEmoji(p.country_iso2)} ${p.country_iso2 ?? ''} · ${p.area_name ?? ''}${p.locality_name ? ' · ' + p.locality_name : ''}</div>
              ${p.title ? `<div style="font-weight:600;margin:4px 0">${p.title}</div>` : ''}
              <div style="color:#444">${p.description ?? ''}</div>
              <div style="margin-top:6px;font-size:11px;color:#666">
                ${p.category_label ?? 'Uncategorized'} · ${p.verification_status}${p.incident_status ? ' · ' + p.incident_status : ''}
              </div>
              <a href="/intel/${p.id}" style="display:inline-block;margin-top:8px;color:#2563eb;font-weight:600">Open report →</a>
              ${p.locality_id ? `<a href="#" data-geo-follow="LOCALITY:${p.locality_id}" style="display:inline-block;margin:8px 0 0 10px;color:#2563eb">Follow ${p.locality_name ?? 'area'}</a>` : ''}
            </div>`)
          .addTo(m);
      });
      for (const layer of ['clusters', 'markers']) {
        m.on('mouseenter', layer, () => { m.getCanvas().style.cursor = 'pointer'; });
        m.on('mouseleave', layer, () => { m.getCanvas().style.cursor = ''; });
      }
      // Delegated geo-follow clicks inside popups.
      mapRef.current?.addEventListener('click', (ev) => {
        const el = (ev.target as HTMLElement).closest('[data-geo-follow]') as HTMLElement | null;
        if (!el) return;
        ev.preventDefault();
        const [type, id] = el.dataset.geoFollow!.split(':');
        void api.post(`/v1/social/geo/${type}/${id}/follow`).then((r) => {
          el.textContent = r.ok ? 'Following ✓' : 'Follow failed';
        });
      });
      void refresh();
    });
    m.on('moveend', () => void refresh());
    return () => { m.remove(); map.current = null; };
  }, []);

  useEffect(() => { void refresh(); }, [filters, refresh]);

  useEffect(() => {
    void api.get<{ items?: Array<{ id: string; key: string; label: string }> } | Array<{ id: string; key: string; label: string }>>('/v1/categories')
      .then((r) => {
        const rows = Array.isArray(r.data) ? r.data : (r.data?.items ?? []);
        if (r.ok) setCategories(rows);
      });
  }, []);

  return (
    <ScreenStub title="Map" purpose="Geographic discovery — clustered intel markers, density and hotspots.">
      <div className="oi-row" style={{ flexWrap: 'wrap', gap: 'var(--oi-space-2)' }}>
        <FilterChip active={!categoryId} onClick={() => setCategoryId(null)}>All</FilterChip>
        {categories.slice(0, 8).map((c) => (
          <FilterChip key={c.id} active={categoryId === c.id} onClick={() => setCategoryId(categoryId === c.id ? null : c.id)}>
            {c.label}
          </FilterChip>
        ))}
        <FilterChip active={verifiedOnly} onClick={() => setVerifiedOnly(!verifiedOnly)}>Verified only</FilterChip>
        <FilterChip active={developingOnly} onClick={() => setDevelopingOnly(!developingOnly)}>Developing</FilterChip>
        <FilterChip active={densityOn} onClick={() => setDensityOn(!densityOn)}>Density</FilterChip>
        {TIMEFRAMES.map((t) => (
          <FilterChip key={t.key} active={timeframe === t.key} onClick={() => setTimeframe(t.key)}>{t.label}</FilterChip>
        ))}
      </div>

      <div style={{ position: 'relative' }}>
        <div ref={mapRef} style={{ height: '62vh', minHeight: 420, borderRadius: 'var(--oi-radius-md)', overflow: 'hidden' }} />
        {hotspots.length > 0 && (
          <div style={{
            position: 'absolute', top: 12, left: 12, zIndex: 5, maxWidth: 280,
            background: 'var(--oi-bg-secondary)', borderRadius: 'var(--oi-radius-md)',
            padding: 'var(--oi-space-3)', boxShadow: 'var(--oi-elevation-2, 0 4px 16px rgba(0,0,0,.3))',
          }}>
            <div className="oi-caption" style={{ fontWeight: 700, marginBottom: 6 }}>
              Hotspots <span title="Report volume — not confirmed severity" style={{ opacity: .7 }}>ⓘ volume</span>
            </div>
            {hotspots.slice(0, 5).map((h, i) => (
              <div key={i} className="oi-caption" style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                <span>
                  {flagEmoji(h.country_iso2)} {h.area_name ?? h.country_iso2 ?? 'Unknown'} · {h.report_count} reports
                </span>
                <span title="Confirmed/verified — separate from volume" style={{ color: 'var(--oi-accent-primary)' }}>
                  {h.confirmed_count > 0 ? `${h.confirmed_count}✓` : `${h.verified_count}v`}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      <p className="oi-caption" style={{ opacity: 0.75 }}>
        {mode === 'clusters' ? 'Zoom in for individual reports — ' : ''}
        Marker color = category · ring = developing incident · hotspots show volume, never severity claims.
        © OpenStreetMap contributors
      </p>
    </ScreenStub>
  );
}
