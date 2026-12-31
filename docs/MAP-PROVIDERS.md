# Map providers — selection, cost, licensing

Prompt 09 decision record. Nothing here is invented: both providers below are
real, publicly documented services with known terms.

## Tile provider (chosen for dev): OpenStreetMap raster tiles

- **Endpoint:** `https://tile.openstreetmap.org/{z}/{x}/{y}.png`
- **License:** map data © OpenStreetMap contributors, ODbL; tiles © OSM
  Foundation. **Attribution is mandatory** — rendered in-app via the
  attribution control (`© OpenStreetMap contributors`).
- **Cost:** free for light/dev usage under the OSM Tile Usage Policy —
  which explicitly forbids heavy/scraping/production-scale use without a
  CDN-level arrangement. This is a *development* choice.
- **Client:** MapLibre GL JS 5.x (web), flutter_map 8.x (mobile) — both
  render raster tiles natively; no provider SDK or vendor lock-in.

### Production upgrade path (not purchased — documented)

| Provider | Free tier | Notes |
|---|---|---|
| **MapTiler** | 100k tile loads/mo | vector tiles, hosted styles; API key required |
| **Protomaps** | free self-host | PMTiles single-file basemap, CDN-friendly, our data stays ours |
| **Stadia Maps** | 200k credits/mo | hosts Stamen + OSM vector styles |

Recommended for production: **Protomaps PMTiles self-hosted** alongside the
media bucket (S3-compatible host) — no per-tile metering, no third-party
data sharing. Swap is config-only (one style URL).

## Geocoding (chosen): internal GeoNames database

We do **not** call an external geocoder at runtime — the `/geography/search`
and `/geography/resolve` endpoints query our imported GeoNames corpus
(345k+ aliases, see `database/geography/README.md`, CC-BY 4.0 with recorded
attribution). This keeps location resolution offline-capable, license-clean
and latency-bounded.

If address-level geocoding is needed later, **Nominatim** (OSM's geocoder)
is the natural pairing: public endpoint `nominatim.openstreetmap.org` under
its usage policy (1 req/s, attribution, no bulk), or self-hosted for scale.

## Server-side spatial work

All marker fetching, clustering, density and hotspot aggregation runs in
PostGIS (`ST_Intersects` on bbox, `ST_SnapToGrid` cell lattice, centroid
aggregation). The client never receives more than ~400 cells/markers per
viewport — no client-side clustering library needed on either platform.

## Marker visual language

- Fill color = intel category (design-token `categoryColor(key)` — same
  palette on web + Flutter via generated tokens).
- Amber ring = `DEVELOPING`/`ESCALATING` incident status.
- Cluster circles = count-scaled, dominant-category colored.
- Density layer shades **report volume only** — hotspots list confirmed
  counts alongside volume; volume is never labelled an emergency.
