# ADR-0002: Technology stack and version pinning

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

The vision locks the stack (Flutter, Next.js, NestJS, PostgreSQL+PostGIS,
Prisma, Redis, R2, WebSockets, BullMQ, Python AI service, Docker). Package
versions must be stable and mutually compatible, recorded exactly.

## Decision

| Component        | Choice            | Pin        | Rationale                                        |
| ---------------- | ----------------- | ---------- | ------------------------------------------------ |
| Runtime          | Node.js           | `>=20.11`  | Active LTS line; `.nvmrc` = 20                    |
| API framework    | NestJS            | `^11.2.16` | v12.8.0 released 2026-12-29 — too fresh           |
| Web/admin        | Next.js           | `^15.5.31` | Stable App Router line                            |
| ORM              | Prisma            | `~6.19.3`  | v8 changes config/generator model — see ADR-0003  |
| Queues           | BullMQ            | `^5.34`    | Mature worker/queue API                           |
| Cache client     | ioredis           | `^5.4`     | Standard for BullMQ + app cache                    |
| TypeScript       | tsc               | `~5.9.3`   | TS 7 (Go compiler) ecosystem is still settling    |
| Validation (API) | class-validator   | `^0.15`    | Nest-native DTO validation                        |
| Shared schemas   | zod               | `^4`       | Portable client/service contracts                 |
| API logging      | nestjs-pino/pino  | `^4`/`^9`  | Structured logs, request-id correlation           |
| AI service       | FastAPI           | `0.115.x`  | pinned exact in requirements.txt                  |
| Mobile           | Flutter           | `3.32.4`   | installed stable; Dart `^3.8.1`                    |
| Database         | postgis/postgis   | `16-3.5`   | PostgreSQL 16 + PostGIS 3.5                        |
| Redis            | redis             | `7-alpine` | BullMQ requires Redis ≥ 5                          |

Exact resolved versions live in `package-lock.json`,
`services/ai-engine/requirements*.txt`, and `apps/mobile/pubspec.lock`
(dependency manifest: `docs/architecture/DEPENDENCIES.md`).

## Consequences

- Renovate/Dependabot can manage upgrades; `~`/`^` ranges are deliberate.
- Upgrading Prisma to v7/8 and NestJS to v12 are queued as explicit work
  items, not silent drift.
