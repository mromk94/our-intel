# Performance Results — Our Intel API

Date: 2026-12-31 · Environment: local dev stack (Postgres 16+PostGIS, Redis 7, built
`node dist/main.js`, localhost loopback). **Dataset is small (~10 reports)** — these are
baseline smoke numbers proving the request path is fast and correctly indexed, not a
capacity proof. Re-measure against a production-sized dataset before launch.

## Targets vs measured

### Reads — target p95 < 300 ms ✅ all pass

| Endpoint | n | p50 | p95 | max |
|---|---|---|---|---|
| `GET /feed/global?sort=new` | 40 | 10.7 | **21.9** | 207.2 |
| `GET /intel` (list) | 40 | 18.4 | **29.5** | 34.2 |
| `GET /intel/:ref` (detail) | 40 | 24.6 | **36.5** | 40.9 |
| `GET /map/markers` z12 Lagos | 40 | 13.3 | **15.6** | 47.7 |
| `GET /map/markers` z4 world | 40 | 11.3 | **14.2** | 17.1 |
| `GET /search?q=` (NL) | 40 | 18.8 | **22.3** | 22.5 |
| `GET /pulse?countryId=NG` | 40 | 22.2 | **34.4** | 78.2 |
| `GET /trends?windowHours=24` | 40 | 14.2 | **18.5** | 26.3 |
| `GET /pulse/summary` | 20 | 18.7 | **22.1** | 24.9 |
| `GET /notifications` | 40 | 10.5 | **13.7** | 19.2 |
| `GET /users/me` | 40 | 12.9 | **16.4** | 17.8 |
| `GET /users/me/export` | 40 | 16.0 | **26.6** | 63.3 |

### Writes — target p95 < 500 ms ✅ all pass

| Endpoint | n | p50 | p95 | max |
|---|---|---|---|---|
| `POST /intel/:id/comments` | 20 | 21.4 | **33.6** | 39.2 |
| `POST /intel/drafts` | 15 | 23.8 | **43.9** | 47.2 |
| `PUT /intel/:id/reactions/:kind` | 15 | 18.9 | **25.7** | 101.6 |
| `PATCH /notifications/preferences` | 15 | ~13 | **22** | — |
| `POST /notifications/read-all` | 10 | 13.4 | **14.4** | 17.2 |

### Concurrency

| Scenario | Result |
|---|---|
| 20 parallel comment posts | all 201, p95 **94.1ms**, max 94.4ms — no lock contention |
| 30 parallel feed reads | all 200, p95 **202.4ms** — under target; the ranked-feed path shares DB pool |

### Real-time events — target p95 < 2 s ✅

| Path | p50 | p95 | max |
|---|---|---|---|
| publish → `/feed` socket `intel.report.published` | 632ms | **998ms** | 1056ms |

> **Exception found and fixed**: with a 3s outbox poll the same measurement was
> **p50 2686ms / p95 2786ms — over target**. Root cause: latency was poll-interval-bound.
> `TICK_MS` → 1000 (one indexed query + ≤50-row batch per tick; overlap-guarded).
> Scale-up path: pg `LISTEN/NOTIFY` waking the relay on insert — documented for when a
> second API instance ships.

## Where the time goes / indexing

- Feed + list queries ride `intel_reports_lifecycle_visibility_created_at_idx`.
- Map geo filters ride `*_public_location_gist` (GiST); world-spanning bboxes skip the
  spatial predicate entirely (antipodal edge fix, P09).
- Ranked-feed raw SQL is DISTINCT-joined; BigInt counts cast to `::int`.
- Pagination is cursor-based (`paginateById`) — no OFFSET scans.
- First-page feed results are Redis-cached 30s per viewer.

## Availability target (99.9% monthly ≈ 43.8 min downtime)

Not measurable in dev — see DEPLOYMENT.md for the controls that support it
(health/readiness probes, fail-open rate limiter, dead-lettered outbox processing,
restart-friendly built process).

## Known limits

- Single-node outbox relay + socket gateway (sticky sessions / Redis adapter needed before
  horizontal socket scaling).
- No CDN in front of media; presigned URLs hit MinIO directly.
- Feed cache is per-viewer key — memory grows with concurrent viewers (TTL-bounded).
