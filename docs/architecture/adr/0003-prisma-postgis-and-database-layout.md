# ADR-0003: Prisma + PostGIS layout

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

The platform is geospatial at its core (map, hotspots, geographic
subscriptions, location resolution). Prisma has no native geometry type.

## Decision

1. `database/` is a dedicated npm workspace owning `prisma/schema.prisma`,
   `migrations/`, `seeds/`, and the future `geography/` import pipeline.
   The generated `@prisma/client` is a shared dependency for api + workers.
2. PostGIS enabled via `datasource db { extensions = [postgis] }`
   (`postgresqlExtensions` preview feature).
3. Geometry columns declared as `Unsupported("geography(..., 4326)")`;
   spatial reads/writes use `$queryRaw`/`$executeRaw` with `ST_*` functions.
4. Prisma pinned to `~6.19.3`. Prisma 7/8 replace `prisma-client-js` with the
   ESM `prisma-client` generator and require `prisma.config.ts` — a real
   migration, deferred until the domain schema exists (revisit at Prompt 04).

## Consequences

- Migration pipeline proven now (`countries` table + PostGIS extension).
- Raw SQL for spatial work is a documented, deliberate seam — encapsulated
  behind repository/service layers later, never scattered in controllers.
- Known follow-up: Prisma v7/8 upgrade is tracked tech work, not drift.
