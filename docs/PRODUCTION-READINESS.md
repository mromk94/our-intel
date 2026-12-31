# Production-Readiness Report — Our Intel

Date: 2026-12-31 · Verdict: **NOT production-ready** — core controls are in place and
measured, but named blockers below must close first. This report makes no readiness claim
while they stand.

## What was verified this pass (measured, not asserted)

| Check | Result |
|---|---|
| Anonymous-report authorId leak | **Fixed** — was live; now null for all non-author viewers (spec + live E2E) |
| Global request throttling | **Added + live-verified** — 121st anon req/min → 429 |
| Personal-data export | **Added + live-verified** — 14-section export, no hashes |
| Self-service account deletion | **Added + live-verified** — tombstone, session revoke, device purge |
| Backup + restore | **Scripted + actually restored** — 22MB → 60 tables into scratch DB |
| Read p95 vs 300ms target | **All under** — worst read 36.5ms |
| Write p95 vs 500ms target | **All under** — worst write 43.9ms |
| Realtime p95 vs 2s target | **Fixed then verified** — was 2.79s; 998ms after 1s outbox tick |
| Test suite | 112/112 green; tsc + eslint clean |

## Blockers before production (honest list)

| # | Severity | Blocker |
|---|----------|---------|
| B-1 | **Critical** | **Single-node realtime+outbox** — socket gateway and relay are in-process; >1 API instance silently breaks fan-out. Needs Redis socket adapter + claimed outbox (SKIP LOCKED / LISTEN-NOTIFY). |
| B-2 | **Critical** | **No TLS / LB / DNS in place** — app listens HTTP on :3001; production needs TLS termination + HSTS (R-1). |
| B-3 | **High** | **Secrets are dev defaults** — `change_me_dev_only` passwords, empty JWT/SMTP/AI keys. Add a production boot-assert (R-3) AND provision real secrets via a manager. |
| B-4 | **High** | **Perf numbers are dev-dataset baselines** (~10 reports, localhost). Targets met, but a production-scale load test with a realistic dataset is unmeasured. |
| B-5 | **High** | **Media backup/policy gap** — `backup-db.sh` covers Postgres only; S3 objects need lifecycle/backup + a CDN in front. |
| B-6 | **High** | **Legal review open** — NDPA registration/DPIA/cross-border assessment + privacy-policy text unwritten (PRIVACY-COMPLIANCE.md has the checklist). |
| B-7 | Medium | **Availability unmeasured** — 99.9% target has no production monitoring/uptime proof yet; wire `queue/stats` + health probes to a monitor. |
| B-8 | Medium | **Rate limiter fails open** on Redis outage (documented trade-off) — needs the alert + optional local fallback (R-2). |
| B-9 | Medium | **Dev-session endpoint** exists in the binary — disabled by `APP_ENV=production` check, but verify prod env actually sets it. |
| B-10 | Low | Push provider is a stub — real APNs/FCM integration pending. |

## Architecture posture

- **Strong**: auth (rotation+reuse-kill), 9-role authz, layered rate limiting, upload
  hardening, parameterized SQL, audited privileged access, transactional outbox with
  dead-lettering, public/restricted location separation.
- **Single-node seams**: realtime gateway, outbox relay, feed cache (Redis-safe), MinIO media.
- **Missing production layers**: TLS/LB, real secrets management, production monitoring,
  S3 backup/CDN, multi-instance realtime.

## Sign-off

Engineering systems verified against their dev environment behave as designed and meet
performance targets at current scale. The platform is **staging-ready** — it is not
production-ready until B-1..B-6 close and a production-environment load+restore rehearsal
has run.
