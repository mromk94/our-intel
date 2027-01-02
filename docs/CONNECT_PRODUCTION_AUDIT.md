# OUR INTEL CONNECT — Production-Readiness & Security Audit

Audited: 2027-01-02 · Scope: CONNECT-01 … CONNECT-14 (all 15 components)
Method: live adversarial verification against the dev API + code-level
invariant review + 913-test suite (61 suites). Every claim below was
verified against a running system or is marked as code-verified only.

Verdict: **production-ready for a controlled launch**, subject to the
deployment checklist (§5) and the open items register (§4).

---

## 1. Functional integration — verified live

| Flow | Result | Evidence |
|---|---|---|
| Agent registration | PASS | `/v1/connect/agents`, provider provision, DCR — all mint `agt_` ids |
| User authorization (consent) | PASS | `/connect/oauth/decide` — grant + single-use code under PKCE |
| Token issuance | PASS | `/v1/oauth/token` — `oi_at_`/`oi_rt_` pair, sha256-only storage |
| Token refresh | PASS | `grant_type=refresh_token` rotates both halves; confidential clients require `client_secret` |
| Permission enforcement | PASS | `community.bookmark`/`comment` → `SCOPE_DENIED` without scope; `tools/list` filters by grant |
| Action execution | PASS | `intel.search_reports`, `intel.get_report`, `community.like`, `routes.analyze` (3 corridor findings) |
| Report submission | PASS | `reporting.create_draft` → `PENDING_APPROVAL` → approve → execute |
| Comments / likes / bookmarks | PASS | like executed; bookmark/comment correctly denied (scope) — grant them to enable |
| Corroboration | PASS | `verification.request_corroboration` approval-gated (`reports:corroborate`) |
| Route intelligence | PASS | corridor sweep classifies findings + disruption rollup |
| Background tasks | PASS | routines run on scheduler tick (CONNECT-10 live-verified delivery) |
| Notifications | PASS | `personal.notifications` reads inbox; routine/webhook failure notices land |
| Webhooks | PASS | signed delivery verified receiver-side (CONNECT-12), retries + circuit breaker |
| Revocation | PASS | suspend → live token `UNAUTHORIZED` in <1s; resume restores |

## 2. Security audit — adversarial results

| Attack | Result | Detail |
|---|---|---|
| No/garbage/wrong-prefix token | BLOCKED | `UNAUTHORIZED` on all three |
| Agent token → session endpoints | BLOCKED | `Invalid or expired session` — planes are disjoint |
| Session token → agent endpoints | BLOCKED | `Missing agent access token` |
| Refresh-token replay | BLOCKED + PUNISHED | second presentation of a consumed `oi_rt_` = theft signal → **entire credential family revoked** (RFC 6819 detection), live-verified twice |
| Permission escalation | BLOCKED | `SCOPE_DENIED` per scope; secondary-scope checks inside actions (`locations:precise` inside `routes.analyze`) |
| Cross-user approval decide | BLOCKED | `NotFound` — ownership check before decision |
| Agent impersonation | BLOCKED | token binds server-side connection+agent; `client_id` can't be swapped |
| OAuth redirect manipulation | BLOCKED | exact-match allowlist; `https://evil.example/steal` → `invalid_request`; DTO rejects unknown params |
| CSRF | N/A by design | bearer-only auth, no ambient cookies; CORS is an explicit origin list |
| SSRF (webhook register) | BLOCKED | `http` non-localhost rejected; `https://169.254.169.254` → `resolves to a private or reserved address`; DNS-pinned lookup defeats rebind; enforced at execution even through an approved approval |
| Injection | PASS | all raw SQL is `Prisma.sql` parameterized fragments (audited `routines.service` geo/topic queries); action inputs go through strict validators |
| Rate-limit bypass | PASS | per-connection `rl:agent:{conn}:{min}` Redis cap (app override wins), action-execution limiter, global guard — 429s verified live |
| Webhook forgery | PASS | `X-OI-Signature: t=…,v1=…` HMAC-SHA256 over `timestamp.body`, per-webhook derived secret; verified receiver-side with real + tampered payloads |
| Duplicate execution | PASS | `(connection_id, idempotency_key)` unique — 2 calls, 1 ledger row, verified live |
| Post-revocation execution | PASS | suspended connection → token dead immediately; approvals can't be consumed (`APPROVAL_NOT_USABLE`), consumed approvals can't replay (`APPROVAL_CONSUMED`), tampered input → `APPROVAL_MISMATCH` |
| Payload binding | PASS | approved payload deep-equals request input — byte-for-byte, verified live |

## 3. Trust & safety floors

| Invariant | Status | Mechanism |
|---|---|---|
| AI cannot fabricate eyewitness | ENFORCED | agent-filed `FIRSTHAND_EYEWITNESS` requires the **user's own ≥40-char statement**; self-confirm forbidden; approval shows the exact statement |
| AI cannot assign official verification | ENFORCED | `verification.assess` files **labelled** assessments; never touches `verificationStatus`. `CONTRADICTS` queues a human AI_FLAG review |
| High-risk = approval | ENFORCED | `tier !== 'AUTO'` ⇒ approval floor; users can only **raise** floors, never lower |
| Accurate attribution | ENFORCED | `viaAgentId` on confirmations, `agentId`+`connectionId` on assessments/ledger, provenance-labelled dashboard timeline |
| Private info protection | ENFORCED | `locations:precise` independently gated; diplomatic-restriction scoping on webhooks; developer analytics expose counts, never users |
| Immediate revocation | ENFORCED | suspend/revoke kills tokens in <1s; `revoke-all` cascades |
| No self-grants | ENFORCED | permission mutation is session-plane only; no action mutates its own grant |

## 4. Outstanding issues

**Fixed during this audit:**
1. `CommentItem.tsx` missing `'use client'` — web build break. Fixed.
2. `outbox_events` pending-scan missing index — relay would seq-scan as history grows. Fixed (partial index, migration `20270221000000_connect_hardening_indexes`).
3. `intel_reports.public_location` (geography) missing GiST index — corridor sweeps seq-scanned. Fixed (same migration).
4. `ProvidersService.provision` non-idempotent on live grant — `establish` threw `Already connected`. Now rotates the credential pair. Fixed + spec'd.
5. Troubleshooting text skipped placeholder rendering (`{{api}}` leaked). Fixed + spec'd.

**Open items (documented, not blocking):**
- `connect_activities` grows unboundedly — add a retention/partition policy before sustained volume.
- DCR endpoint (`/v1/oauth/register`) is public-by-design; spam control relies on the global rate limit. Registered clients are inert until a user consents — consider a per-IP cap if abuse appears.
- Webhook `deliveries` retention is likewise unbounded.
- Routine + webhook workers are single-process intervals — scale-out requires the documented multi-replica claim semantics (atomic claim exists for routines; the outbox relay's `running` flag is per-process only — run exactly one API replica with workers enabled, or shard the tick).

## 5. Deployment instructions

```bash
# 1. infra — Postgres 15+ (postgis for geography), Redis 7+
docker compose up -d db redis

# 2. API
cd apps/api && npm ci && npx prisma migrate deploy   # applies all migrations incl. connect hardening
npm run build && node dist/main.js                    # or pm2/systemd

# 3. Web
cd apps/web && npm ci && npm run build && npm start

# 4. verify
curl https://api.<domain>/api/v1/health          # {status:"ok", checks:{database,redis}}
curl https://api.<domain>/api/v1/health/ready    # readiness probe
curl https://api.<domain>/api/.well-known/oauth-authorization-server
```

Deploy notes:
- Exactly **one** worker-enabled replica may run the outbox/webhook/routine ticks, or partition them — the in-process tick is not leader-elected.
- `WEB_BASE_URL` must be the public web origin — it feeds OAuth `authorization_endpoint` in AS metadata and consent links.
- Webhook egress requires outbound HTTPS; private-IP destinations are refused by design.

## 6. Environment variables (CONNECT surface)

| Var | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | Postgres DSN (postgis-enabled db) | — |
| `REDIS_URL` | rate limits + caches | — |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | session signing | required, 32+ chars |
| `WEB_BASE_URL` | public web origin (consent URLs, AS metadata) | `http://localhost:3000` |
| `CORS_ORIGINS` | explicit web origins | — |
| `CONNECT_WEBHOOK_SECRET` | master key → per-webhook HMAC secrets | falls back to `JWT_REFRESH_SECRET` |
| `WEBHOOK_TIMEOUT_MS` | delivery POST timeout | `10000` |
| `WEBHOOK_EXPIRY_WARN_DAYS` | `agent.authorization_expiring` lead | `7` |
| `RATE_LIMIT_AGENT_PER_MIN` | per-connection agent-plane cap | `240` |
| `RATE_LIMIT_ANON_PER_MIN` / `RATE_LIMIT_AUTH_PER_MIN` | global throttle | `120`/`600` |
| `ROUTING_OSRM_URL` | route engine (empty → straight-line, disclosed) | — |
| `ROUTING_CORRIDOR_KM` / `ROUTING_MAX_CORRIDOR_KM` / `ROUTING_STALE_HOURS` | corridor sweep params | `2`/`15`/`96` |

## 7. Database migrations

- Migrations are SQL files under `database/migrations/<ts>_<name>/migration.sql`, applied by `prisma migrate deploy`; history is recorded in `_prisma_migrations`.
- The audit added `20270221000000_connect_hardening_indexes` (outbox partial index + geography GiST) — idempotent (`IF NOT EXISTS`), already applied + recorded in dev.
- `connect-registry` system user (DCR client owner) is seeded by `20270220000000_provider_onboarding` — do **not** delete that row; DCR fails closed without it.

## 8. API + MCP documentation

- Interactive docs: `/developers/docs` (quickstart, auth, OAuth+PKCE, RFC 8628 device flow, REST catalog, MCP transport, tool catalog, permission tiers, error envelope, webhook signature verification in node+python, rate limits, example integrations, SDK contract).
- OpenAPI: `API_DOCS_ENABLED=true` → Swagger at `/api/docs`.
- MCP: `POST {api}/v1/connect/mcp` (Streamable HTTP, Bearer `oi_at_`), discovery at `/api/.well-known/oauth-protected-resource` + `/api/.well-known/oauth-authorization-server`, DCR at `POST /v1/oauth/register`. 56 tools, filtered by grant.
- Guided onboarding for end users: `/connect/ai` (CONNECT YOUR AI).

## 9. Operational monitoring

- `GET /v1/admin/connect/ops/metrics` (staff): outbox pending/dead/failed-24h, webhook status + circuit-broken count + delivery tallies, executions/hour by status, auth anomalies/24h, pending approvals, connection/agent tallies. Poll it; alert on `outboxPending` growth, `circuitBroken>0`, `authAnomalies24h` spikes, `FAILED` execution rate.
- `GET /v1/health` + `/health/ready` — dependency liveness/readiness.
- Security events per user: `GET /v1/connect/security-events`; staff activity feed: `GET /v1/admin/connect/activity`.
- Logs are structured NestJS Logger lines (`[Service] message`) — ship stdout; WARN lines carry worker failures, dead-letters, rate-limit anomalies.
- Auth anomalies are audit rows `connect.auth.*` (secret mismatch, PKCE failure, refresh reuse) — queryable + counted in ops metrics.
