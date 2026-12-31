# Security Assessment — Our Intel API

Date: 2026-12-31 · Scope: `apps/api` (NestJS), `apps/web`, `apps/admin`, realtime gateway, storage pipeline.
Method: full code-path review + live verification on the running dev stack (Postgres 16 + PostGIS, Redis 7).

## Posture summary

| Area | Verdict | Notes |
|---|---|---|
| Authentication | ✅ Strong | Opaque bearer sessions, sha256 at rest, rotation + reuse detection |
| Authorization | ✅ Strong | 9 staff roles enforced backend-wide; SUPER_ADMIN bypass is explicit |
| SQL injection | ✅ Clean | All raw SQL parameterized via `Prisma.sql`; no `queryRawUnsafe` |
| XSS | ✅ Clean | React-escaped output; no `dangerouslySetInnerHTML` anywhere |
| CSRF | ✅ Not applicable | Bearer tokens in headers, not cookies; CORS allow-listed |
| SSRF | ✅ No surface | Server never fetches user-supplied URLs; uploads are client→S3 presigned |
| File uploads | ✅ Strong | Two layers: pre-sign mime/size policy + worker magic-byte sniffing; executables rejected; documents refused |
| Rate limiting | ✅ Layered | Global per-IP/per-user cap + tighter endpoint limits (auth, confirms, evidence, appeals) |
| Session security | ✅ Strong | 30-day TTL, `lastUsedAt` tracking, list/revoke/logout-all, reset-kills-sessions |
| Token rotation | ✅ Strong | Rotated-token reuse revokes the entire session family |
| Privileged access | ✅ Strong | Justification-gated reveals + dedicated access log + audit trail |
| Sensitive location | ✅ Fixed this pass | `restricted_location` is `Unsupported` (never selected); reveal only via audited endpoint |
| Data leakage | ✅ Fixed this pass | See C-1 below |
| Secrets | ✅ Adequate | `.env` gitignored; dev defaults marked `change_me_dev_only`; see R-3 |

## Critical fix applied this pass

**C-1 — Anonymous-report deanonymization via `authorId` (HIGH, fixed + regression-tested + live-verified).**
`REPORT_SELECT` included `authorId`; `present()` nulled the `author` relation but left `authorId` in the
payload — any viewer could deanonymize an "anonymous" report. Fixed in `intel.service.ts`,
`feed.service.ts`, and `search.service.ts`: anonymous reports now hide **both** fields for every
viewer except the author themselves. Staff deanonymization goes through the audited
`GET /admin/intel/:id/reveal/anonymous_author` endpoint. Live proof: `OI-2026-0010` — anonymous
viewers and other users get `author:null, authorId:null`; the author sees their own identity.

## Fixes applied this pass

- **Global rate limiter** (`GlobalRateLimitGuard`): public reads previously had no cap — feed,
  search, map were unbounded. Now 120 req/min anonymous (per-IP), 600 req/min authenticated
  (per-user), env-tunable, health probes exempt, fail-open if Redis is down. Live-verified:
  requests 121–130 in a minute → 429.
- **Swagger defaults off in production** — `API_DOCS_ENABLED` no longer defaults `true` under
  `env=production`; API surface is not public documentation.
- **Outbox tick 3s → 1s** — realtime target enforcement (see PERFORMANCE.md).

## Verified-existing controls (no change needed)

- Login: uniform failure message (no account disclosure), 5-attempt lockout (15 min), per-IP limit
  (10/min login, 5/min register). Recovery endpoint always 200.
- Password reset kills all sessions; dev-session mint disabled in production.
- `ValidationPipe` with `whitelist + forbidNonWhitelisted` on every request — unknown fields 400.
- helmet + compression; CORS from `CORS_ORIGINS` env.
- Moderation writes enforce restrictions (`assertNotRestricted` — POST_INTEL/COMMENT/REACT/MESSAGE).
- Dedupe keys on notifications (P2002→null); transaction-written outbox events.
- Geo columns: `public_location` (queryable, snappable) vs `restricted_location` (reveal-only).
- Media: `DOCUMENT` kind rejected outright; mime allow-list per kind; magic-byte checks catch
  PE/ELF/Mach-O/shebang regardless of claimed type; `IsUrl(require_tld:false)` for evidence.
- DB indexing: GiST on both geography columns; composite `(lifecycle, visibility, created_at)`
  feed index; hierarchy + status indexes.

## Remediation list (remaining — ranked)

| # | Severity | Item | Recommendation |
|---|----------|------|----------------|
| R-1 | Medium | No HTTPS termination in-app | Terminate TLS at the load balancer/proxy; enforce `Strict-Transport-Security` there. |
| R-2 | Medium | Rate limiter fails open on Redis outage | Documented trade-off (availability). Add alerting on `rate-limit backend unavailable` log lines; consider a local in-process fallback limiter. |
| R-3 | Medium | Dev-default secrets (`change_me_dev_only`, empty JWT secrets) | Add a boot-time assertion in production: refuse to start when `DATABASE_URL`/JWT/S3 secrets are unset or match dev defaults. |
| R-4 | Low | Session `ip`/`userAgent` captured but not bound | Optionally warn on IP/UA drift for sensitive actions (staff). |
| R-5 | Low | Outbox relay is single-node | Documented; for multi-instance deploys add a Postgres `FOR UPDATE SKIP LOCKED` claim or pg LISTEN/NOTIFY leader. |
| R-6 | Low | Payload size limits default | Set explicit `bodyParser` limits (e.g. 1MB JSON) behind the proxy. |
| R-7 | Info | CSP headers are helmet defaults | Tune `contentSecurityPolicy` when a concrete frontend origin list is finalized. |

## Sensitive-data exposure review

| Data class | Storage | Public exposure | Access path |
|---|---|---|---|
| Anonymous author identity | `intel_reports.author_id` | **None** (null in all public payloads since C-1) | Audited reveal only |
| Exact coordinates | `restricted_location` (PostGIS, `Unsupported`) | **None** — never in Prisma selects | Audited reveal only |
| Public coordinates | `public_location` | Snapped/clustered on map surfaces | Any viewer |
| PII / election / victim reports | `sensitive_tags` | Flag filter is staff-only | TRUST_SAFETY/PLATFORM |
| Email/phone | `users` | Never in public selects (`PUBLIC_PROFILE_SELECT` excludes them) | Self + staff |
| Passwords | `password_hash` (argon2/bcrypt per `passwords.ts`) | Never exported | — |
| Session tokens | `token_hash` (sha256) | Never exported | — |

*Status legend: fixed this pass = code changed + tested + live-verified in this session.*
