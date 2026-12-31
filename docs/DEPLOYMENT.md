# Deployment & Operations — Our Intel

## Stack

- **API** — NestJS, built output: `npm run build` in `apps/api` → `node dist/main.js` on :3001
- **Web** — Next.js `apps/web`; **Admin** — Next.js `apps/admin`
- **Data** — Postgres 16 + PostGIS (`our-intel-db`), Redis 7 (`our-intel-redis`),
  MinIO/S3 (`our-intel-storage`), Mailpit dev SMTP
- **Compose**: `docker compose -f infrastructure/docker/docker-compose.yml --env-file .env up -d`

## Health & monitoring

- `GET /api/v1/health` — liveness + dependency status (db latency, redis ping). Always 200;
  `status` field carries `ok | degraded | down`.
- `GET /api/v1/health/ready` — readiness probe, **503 until Postgres+Redis respond** (2s timeout
  each). Wire this to the LB/orchestrator, not `/health`.
- `GET /api/v1/notifications/queue/stats` (staff) — outbox pending count, delivery status counts,
  dead-letters, per-namespace socket counts. **Scrape this** — a growing `pending` or
  `dead_letter` count is the primary failure signal.
- Structured logs via pino (`requestId` on every envelope error). Wire `LOG_LEVEL=info` in prod.
- Alert on: `rate-limit backend unavailable` (Redis down, limits fail-open), `dead-lettered`
  outbox warnings, health `degraded/down`.

## Backups

```bash
./scripts/backup-db.sh     # compressed custom-format dump + sha256 manifest
                           # → backups/our_intel_<UTC>.pgdump, 30-day retention sweep
```

- Env: `DB_CONTAINER`, `POSTGRES_USER`, `POSTGRES_DB`, `BACKUP_DIR`, `RETENTION_DAYS`.
- Schedule daily (cron/CI artifact) and ship dumps off-host — the container volume is not a
  backup destination. **Media objects in S3 need their own backup/lifecycle policy — this
  script covers Postgres only.**

## Restore — tested procedure

```bash
# Verify-only (default — restores into our_intel_restore_check, reports counts):
./scripts/restore-db.sh backups/our_intel_<ts>.pgdump

# Full promote (verified live in this pass — 60 tables restored):
./scripts/restore-db.sh backups/our_intel_<ts>.pgdump --promote
```

- Default path is **safe**: restores into a scratch DB and prints table/report/user counts.
  `--promote` renames the live DB aside (`our_intel_replaced_<ts>`) and renames scratch in —
  run `prisma migrate deploy` afterward if the dump predates migrations.
- **Restore was actually exercised**: 22MB dump → 60 tables / 9 reports / 10 users, clean
  `pg_restore --exit-on-error`.

## Queue failure handling & dead letters

- Outbox events retry each tick until `attempts >= 10`, then are marked processed with
  `lastError='dead_letter'` — they surface in `queue/stats` and never silently vanish.
- `deliver_after`-deferred deliveries are flushed on each tick after their timestamp.
- Notification `dedupeKey` makes retries idempotent (P2002 → null).

## Rollback

1. **App**: deploys run built artifacts — keep the previous `dist/` (or container image tag);
   rollback = restart on the prior artifact. No in-place mutation during build.
2. **DB**: migrations are forward-only. For rollback after a migration: `restore-db.sh --promote`
   the pre-deploy dump. Keep the `*_replaced_*` database until the release is proven.
3. **Sockets**: gateway is in-process — a rollback restart drops connections; clients
   auto-reconnect with backoff (verified P12).

## Scaling notes (known single-node seams)

- **Realtime gateway + outbox relay are in-process** — one API instance only until a Redis
  socket adapter + `FOR UPDATE SKIP LOCKED` outbox claiming (or pg LISTEN/NOTIFY) lands.
- Feed cache + rate limits already go through Redis — multi-instance-safe as designed.
- Media: presigned client→S3 direct — the API never proxies file bytes.

## Production env checklist

- `APP_ENV=production` (disables dev-session, default-off Swagger)
- `API_DOCS_ENABLED=false` unless intentionally exposing docs
- Real `DATABASE_URL` / `REDIS_URL` / `S3_*` / `JWT_*` / SMTP secrets — **no `change_me_dev_only`
  defaults** (see SECURITY-AUDIT R-3)
- `CORS_ORIGINS` = the real web+admin origins
- `RATE_LIMIT_ANON_PER_MIN` / `RATE_LIMIT_AUTH_PER_MIN` tuned to real traffic
- `S3_PUBLIC_URL` → CDN in front of media
- TLS terminated at the LB; health checks wired to `/health/ready`
