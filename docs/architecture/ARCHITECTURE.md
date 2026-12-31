# OUR INTEL — Architecture

**Version:** 0.1.0 (Prompt 01 — foundation)
**Last updated:** 2026-12-31

## 1. System overview

Our Intel is a global community intelligence platform. Clients (Flutter
mobile, Next.js web) and the admin console talk to a single NestJS API.
PostgreSQL+PostGIS is the system of record; Redis carries cache, rate-limit
and queue state; BullMQ workers handle asynchronous media and incident
processing; a separate Python service provides AI intelligence. Media files
go directly to Cloudflare R2 via signed URLs (implemented in Prompt 07).

```
┌───────────┐  ┌───────────┐  ┌────────────┐
│  mobile   │  │    web    │  │   admin    │
│ (Flutter) │  │ (Next.js) │  │  (Next.js) │
└─────┬─────┘  └─────┬─────┘  └──────┬─────┘
      └──────────────┼───────────────┘
                     ▼  HTTPS + WSS
              ┌─────────────┐        ┌──────────────┐
              │  apps/api   │───────▶│ ai-engine    │
              │  (NestJS)   │  REST  │ (FastAPI)    │
              └──┬───┬───┬──┘        └──────────────┘
        Prisma   │   │   │ BullMQ producers
                 ▼   ▼   ▼
        ┌────────┐ ┌─────┐ ┌────────────────────────────┐
        │Postgres│ │Redis│ │ queues: media-processing,  │
        │+PostGIS│ │     │ │ incident-processing        │
        └────────┘ └─────┘ └─────────────┬──────────────┘
                                         ▼
                          media-worker · incident-processor
                                         │
                                         ▼   R2 (media), Postgres (results)
```

## 2. Workspaces

| Path                          | Runtime    | Responsibility                                          |
| ----------------------------- | ---------- | ------------------------------------------------------- |
| `apps/api`                    | Node/Nest  | REST `/api/v{n}`, auth, validation, OpenAPI, WS (later) |
| `apps/web`                    | Next.js 15 | Public web app (port 3000)                              |
| `apps/admin`                  | Next.js 15 | Admin console (port 3100), RBAC-gated (Prompt 13)       |
| `apps/mobile`                 | Flutter    | Android + iOS                                           |
| `services/ai-engine`          | Python     | AI capabilities, `/health`, `/v1/capabilities`          |
| `services/media-worker`       | Node/tsx   | BullMQ `media-processing` queue                          |
| `services/incident-processor` | Node/tsx   | BullMQ `incident-processing` queue                       |
| `packages/shared-types`       | TS lib     | Domain enums shared across all TypeScript code          |
| `packages/api-contracts`      | TS lib     | Envelope/error/pagination/health contracts              |
| `packages/design-tokens`      | TS/JSON    | Semantic tokens for web, admin and mobile               |
| `packages/validation-schemas` | TS/Zod     | Portable validation schemas                              |
| `database`                    | Prisma     | Schema, migrations, seeds, geography pipeline           |

## 3. API conventions (locked)

- **Base:** `/api` global prefix + URI versioning → `/api/v1/...`
- **Success envelope:** `{ "data": …, "meta": { "requestId": … } }`
  (`ResponseInterceptor`; opt out with `@SkipEnvelope`).
- **Error body:** `{ "error": { code, message, details?, requestId? } }`
  (`AllExceptionsFilter`; 5xx logged, stack traces never leaked).
- **Pagination:** cursor-based for high-volume feeds (`CursorPaginated<T>`).
- **Validation:** global `ValidationPipe` (whitelist + forbid non-whitelisted).
- **Docs:** OpenAPI at `/api/docs` (disabled via `API_DOCS_ENABLED=false`).
- **Request ids:** `x-request-id` propagated or generated; attached to logs
  and envelopes.

## 4. Data conventions (locked)

- UUIDv4 primary keys; `timestamptz` UTC for all timestamps.
- Soft delete via `deletedAt`; revision history for content entities.
- PostGIS `geography(…, 4326)` columns via Prisma `Unsupported` + raw SQL for
  spatial work.
- Public vs restricted location are **separate columns/entities** — this is a
  privacy boundary, not an optimization.
- Transactional outbox pattern for events that must reach queues/websockets.
- Schema changes only via `prisma migrate` — never manual DDL on managed envs.

## 5. Environments & configuration

`development` (local compose) → `staging` → `production`.

- Root `.env` is the single catalog (see `.env.example`); per-app `.env`
  overrides take precedence inside `apps/api`; `process.env` wins overall.
- Boot-time validation (`env.validation.ts`): missing `DATABASE_URL` fails
  fast everywhere; placeholder secrets fail fast outside development.
- No credentials in source; `.env` is git-ignored.

## 6. Health & observability baseline

- API `GET /api/v1/health` → dependency-aware status (`ok|degraded|down`,
  checks: database, redis).
- API `GET /api/v1/health/ready` → 503 until dependencies are up (k8s-ready).
- Workers expose `GET /health` (queue name + redis state); ai-engine exposes
  `/health` + `/ready`.
- Logging: pino structured logs, request-id correlation, auth header
  redaction, pino-pretty in development.

## 7. What this phase deliberately did NOT build

- No auth, user model, intel model, geography data, feed, map, or media
  pipeline — those are Prompts 04–11 with their own specs.
- The Prisma schema contains only `countries` — enough to prove migration +
  PostGIS + connectivity. Domain schema lands in Prompt 04.
- Workers register no job handlers; they prove queue wiring, not processing.

## 8. Key risks / watch-list

- Prisma `prisma-client-js` generator is deprecated upstream (v8 default is
  `prisma-client`) — migration to v7/8 tracked in ADR-0003.
- `flutter create` generated a default `test/widget_test.dart` against the
  counter template — it was updated to match the new `main.dart`.
- Android emulator must use `10.0.2.2` to reach host services (documented in
  `apps/mobile/lib/main.dart` and DEVELOPMENT.md).
