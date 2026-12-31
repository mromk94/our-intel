# Geography data

Source datasets, licensing notes and import scripts for the global geography
engine (Prompt 05).

## Sources in use

| Source | What we import | Licence | Obligations |
| --- | --- | --- | --- |
| GeoNames (`download.geonames.org/export/dump`) | `countryInfo.txt` (all countries + territories), `admin1CodesASCII.txt`, `admin2Codes.txt`, `cities15000.zip`, per-country dumps (`{ISO2}.zip`) | [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Credit GeoNames. See attribution below. |

GeoNames data is free for commercial use under CC-BY 4.0; there is no API key,
no rate limit on the file dumps, and no share-alike requirement. Imported rows
keep their `geoname_id` so provenance stays traceable and re-imports are
idempotent.

**Attribution** (to be shown wherever geography data is presented):
"Geographic data provided by [GeoNames](https://www.geonames.org) (CC-BY 4.0)."

## Sources evaluated, not yet imported

- **OpenStreetMap / Nominatim** — ODbL; share-alike on derived databases and a
  strict usage policy on the public geocoder. Hold for boundaries and
  street-level resolution; would need our own Nominatim/Overpass instance or a
  commercial provider (e.g. Mapbox, LocationIQ) at production load.
- **Authoritative national administrative datasets** — per-country licence
  review required before use (e.g. Nigeria OSGOF, US Census TIGER, Eurostat
  GISCO — GISCO is CC-BY 4.0). Add per country as coverage gaps demand.
- **Boundaries**: `geographic_boundaries` table exists; no source imported yet.

## Import pipeline

`npm run import:geo --workspace @our-intel/database` (`import-geonames.ts`).

- Downloads dumps into `geography/data/` (gitignored), then upserts:
  countries → admin levels 1–2 → cities15000 localities + aliases →
  per-country deep dumps (every populated place + landmark-class features).
- Hierarchy is flexible: `administrative_areas` is a self-referencing
  parent/child tree keyed on full GeoNames codes (`CC.A1.A2`), so countries
  without states/counties work unchanged. ISO 3166-1 (`iso2`/`iso3`) and
  3166-2 (`iso_code`) codes are stored where GeoNames provides them.
- Idempotent: `geoname_id` unique keys + `ON CONFLICT` upserts. Re-run safe.
- Env knobs: `GEO_DEEP=NG,US` (countries to deep-import; empty = none),
  `GEO_CITIES=0` (skip cities15000), `GEO_SKIP_EXISTING=0` (re-import admin
  levels), `GEO_FORCE_DOWNLOAD=1` (refresh cached dumps).

## Coverage

As of the NG deep import: 252 countries, 51,595 administrative areas (levels
1–2), 95,482 localities (34k cities ≥15k pop + full Nigeria dump), 10,870
landmarks, 345,897 aliases. Deep-import further countries with `GEO_DEEP`.
