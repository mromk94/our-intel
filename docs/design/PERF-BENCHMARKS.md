# Performance Benchmarks — Prompt 12

Measured on the local dev stack (Next.js :3000, NestJS :3001, Postgres :5433,
Redis :6380) with the demo seed loaded: 11 users, ~160 published reports,
Lagos geo data. All numbers are end-to-end HTTP timings via `curl`, median /
p95 over 8 runs after one warmup request unless noted.

## API endpoint latency (measured)

| Endpoint | min | p50 | p95 | Notes |
|---|---|---|---|---|
| `GET /v1/feed/global` | 16ms | 18ms | 19ms | Redis first-page cache hit |
| `GET /v1/feed/global?sort=new` (cold) | 87ms | — | — | cache-miss → Prisma ranked/keyset path |
| `GET /v1/feed/for-you` | 15ms | 19ms | 27ms | ranked `(score,id)` keyset, pinned evalTs |
| `GET /v1/feed/following` | 13ms | 17ms | 20ms | |
| `GET /v1/intel/:id` | 52ms | 64ms | 72ms | detail + media renditions |
| `GET /v1/search?q=flood` | 37ms | 40ms | 43ms | |
| `GET /v1/map/points` | 2ms | 2ms | 5ms | pre-aggregated points |
| `GET /v1/notifications` | 18ms | 22ms | 25ms | |
| `GET /v1/users/me` | 21ms | 29ms | 36ms | session + profile join |

## Payload sizes (identity vs gzip)

| Endpoint | raw | gzip |
|---|---|---|
| feed/global (19 cards) | 18.7 KB | 1.7 KB |
| intel/:id | 1.2 KB | 0.7 KB |
| users/me | 1.0 KB | 0.5 KB |

`compression()` is enabled in `main.ts` — the feed shrinks ~11x on the wire.
Responses are already slim because `CARD_SELECT` projects only card fields,
`_count` aggregates instead of joining relation rows, and `media take:1`.

## Web startup (measured)

| Signal | Cold | Warm |
|---|---|---|
| `GET /` TTFB (dev server) | 355ms | 165ms |
| HTML total | 381ms | — |

First-load JS shared across routes: **103 KB** (Next.js 15 static shell;
`/map` is the heaviest route at 398 KB first-load due to the map library —
it's a separate route, so it never taxes the feed).

## Bottlenecks found → fixes shipped

1. **Cold feed painted nothing while loading** — the page showed only a
   "Refreshing…" caption on first visit. Now renders the persistent cache
   instantly (marked "saved … may be out of date") then background-syncs, and
   shows shape-matched `SkeletonCard`s when no cache exists. Same on mobile
   (`_restoreThenLoad` + `_FeedCardSkeleton`).
2. **Duplicate concurrent GETs** — feed refresh + discovery strip fired the
   same request on mount. `api.get` now dedupes identical in-flight GETs.
3. **Offscreen card rendering** — 19+ glass cards all painted eagerly.
   `.oi-feed-slot` applies `content-visibility: auto` +
   `contain-intrinsic-size: 340px` — offscreen cards skip layout/paint while
   the scrollbar stays stable.
4. **No observability** — there was no client perf data at all. New
   `POST /v1/telemetry` ingest + `GET /v1/telemetry/summary` (staff-only),
   `metrics.ts`/`metrics.dart` collectors on both clients, and a Settings →
   Diagnostics card showing local startup/API/error stats.
5. **Credential drift** — the base seed already owns handle `admin`
   (`admin@ourintel.local`); the demo seed updated it in place so
   `credentials.md` now documents the `.local` email.

## Already-fast (verified, not re-engineered)

- Redis 30s first-page feed cache → ~5x (87ms cold → 17ms warm).
- Batched hydration (`Promise.all` for reactions/reposts/bookmarks) — no N+1.
- SQL keyset `(score,id)` cursors on ranked feed; `@@index` coverage on
  `intel_reports` lifecycle/visibility/publishedAt/geo/author/category.
- `helmet` + `compression` middleware; batched card selects.
- Mobile: lazy `ListView.separated`, lite-profile `cacheExtent`, non-blocking
  startup installs, offline outbox + persistent feed cache.
- Web: sessionStorage scroll-snapshot restore, realtime new-report pill
  (no polling), adaptive media ladder (AVIF/WebP variants, ≤720p clips).

## Telemetry contract

`POST /v1/telemetry` — public, `sendBeacon`-friendly (204), ≤100
events/batch, 240 batches/min/IP budget, bounded metric cardinality (2000
keys). `GET /v1/telemetry/summary` — `STAFF_READ`; per-metric count, error
rate, p50/p95/max from a 512-sample reservoir per key. Memory stays flat
regardless of traffic.

Signals collected: startup marks (ttfb, FCP, LCP, `first-frame`,
`first-feed-items`), per-endpoint API latency + failures (id-normalized
names), JS heap % (Chromium), runtime errors, media load failures.

## Reproducing

```bash
TOKEN=$(curl -s -X POST localhost:3001/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"identity":"amara.o@ourintel.dev","password":"OurIntel-Demo!2026"}' \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["data"]["token"])')
for ep in feed/global feed/for-you notifications users/me; do
  curl -s -o /dev/null -w "$ep %{time_total}s\n" \
    "localhost:3001/api/v1/$ep" -H "Authorization: Bearer $TOKEN"
done
# Aggregated client metrics (staff):
curl -s localhost:3001/api/v1/telemetry/summary -H "Authorization: Bearer $TOKEN"
```

Web diagnostics: Settings → Diagnostics (expandable, local data only).
Mobile logs: `metrics flush failed` is swallowed — telemetry never breaks UX.
