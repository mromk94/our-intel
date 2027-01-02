# OUR INTEL CONNECT — Integration Architecture

> Audit of the existing platform + proposed design for delegated
> external-agent access.
>
> **CONNECT-02 shipped** — agent identity + delegation core
> (migration 54 `connect_delegation`): `ConnectAgent` registry
> (`agt_*` client ids), `ConnectConnection` grants (one live
> user↔agent pair, revive-on-reconnect), `ConnectPermission` rows
> over a closed scope registry (`CONNECT_SCOPES`), `ConnectCredential`
> sha256-hashed `oi_at_`/`oi_rt_` pairs with refresh rotation +
> reuse-kill (session doctrine), `ConnectApproval`/`ConnectTask`/
> `ConnectActivity` ledgers, `AgentTokenGuard` resolving the full
> authority chain (credential→connection→agent→user) onto
> `@Public()`+`@UseGuards` agent-plane routes, `/v1/connect` user
> surface, `/v1/agent` agent plane, `/v1/admin/connect` oversight.
> Verified live: register → connect → resolve → scope-deny →
> approve → rotate → reuse-kill → suspend-cascade.
> Outstanding vs this doc: OAuth/device flows, action executor +
> catalog, webhooks, MCP transport, admin panel UI.

## 1. Existing architecture assessment

### Stack
- **Monorepo** — `apps/api` (NestJS 11 + Express), `apps/web` (Next.js
  App Router), `apps/admin` (Next.js), `apps/mobile` (Flutter),
  `packages/{api-contracts, shared-types, ui, design-tokens,
  validation-schemas}`, `database/` (Prisma + Postgres, 53 migrations),
  Redis + MinIO via docker-compose.
- **API conventions** — global `api` prefix, URI versioning `v1`;
  `ApiEnvelope<T>` (`{data, meta}`) / `{error:{code,message,details}}`
  via `ResponseInterceptor` + `AllExceptionsFilter`; strict
  `ValidationPipe` (whitelist + forbidNonWhitelisted); cursor
  pagination for high-volume reads (`@our-intel/api-contracts`);
  Swagger, helmet, cors, pino.

### Authentication — two credential planes already exist
1. **User sessions** — `UserSession` rows, `sha256(token)` lookup,
   `Bearer` resolution in the global `AuthGuard`; refresh rotation
   (`replacedById`, revoked-family semantics), `UserDevice`, expiry,
   `lastUsedAt`. `request.user` is attached for every authed route;
   `@Public()` opts out; public routes still resolve an optional token.
2. **Commercial Intelligence API keys** — `ApiKeyGuard`
   (`modules/pro`): `oi_live_`/`oi_test_` keys, `prefix`-indexed sha256
   compare, `scopes[]` checked per-route via `@RequireScope`, Redis
   per-minute + daily + org-monthly quota counters, `ApiUsageLog`
   per-request audit. `pro/data.controller.ts` is the scoped-REST
   precedent (`/v1/data/intel`, `/geo/summary`, `/incidents`,
   `/categories/stats`, `/history`).

**No OAuth, no JWT, no device flow exists.** CONNECT must add a third
credential plane: *delegated agent tokens* — same hash-lookup doctrine.

### Authorization
- `RolesGuard` + `@Roles(...)` over `UserRole` sets in
  `common/auth/staff-roles.ts` (STAFF_READ / MODERATION / VERIFICATION /
  TRUST_SAFETY / GEOGRAPHY / PLATFORM / ELECTORAL + service-level sets).
- `SUPER_ADMIN` bypasses the guard but is still visible to services.
- Separate org RBAC (`OrgRole`) for commercial accounts.
- All business-rule permission checks live **inside services**
  (ownership, restrictions, visibility, diplomatic gating,
  verification role, reputation standing) — this is the property that
  makes delegation safe: an agent acting *as* a user gets every
  existing check for free if the request arrives with `user` set.

### Business services (agent-action surface)
intel (reports), evidence, verification, interactions (comments,
reactions, reposts, bookmarks), incidents, map, geography
(jurisdiction resolution), media (S3 presign), notifications,
feed, search, community, collections, messaging, social, pulse,
briefing, live, ai (triage/assistant), moderation, admin, governance
(charter/elections/sheriff/commissions/jurisdiction), reputation
(points/ranks/badges/boards/campaigns/integrity/archive), users,
analytics, telemetry, pro.

### Events, workers, scheduling
- **Transactional outbox is the event backbone** — `OutboxEvent`
  rows written in the same tx as state changes;
  `OutboxRelayService` polls every 1s, dispatches to typed handlers
  (notification fan-out + realtime emits), retries to `MAX_ATTEMPTS`,
  `dead_letter` marking. Event vocabulary already covers intel,
  incidents, social, moderation, governance, reputation.
- **BullMQ** is a declared dependency; `MEDIA_QUEUE` producer exists
  in the media module. **No `new Worker` consumer found in-repo** —
  media processing is either external or pending (assumption A4).
- **In-process schedulers** — `briefing.scheduler`, `governance/
  sweep.service`, analytics rollups, hold/milestone sweeps — all
  `setInterval` loops inside the API process.

### Realtime
`RealtimeGateway` (socket.io) authenticates via session token,
rooms by report/broadcast/incident/conversation; relay emits through
`RealtimeService`. Agents do not need sockets — webhooks cover them.

### Media
`StorageService` — S3-compatible presigned PUT only (MinIO dev / R2
prod), multipart resume, post-upload `headObject` verification,
public CDN URLs. `media.controller` signs uploads; `media-policy`
validates type/size. Agents upload via the same presign path.

### Audit
`AuditLog` (`actorId, action, targetType/Id, metadata, ip`, indexed
by action+time) — every sensitive subsystem already writes here.

### Admin
`apps/admin` panel — role-gated sections (shell + `lib/auth` role
groups + `components/ui` kit); `/reputation` console is the template
for a CONNECT oversight section.

## 2. Proposed integration architecture

CONNECT is **one NestJS module** (`modules/connect`) plus thin
surfaces elsewhere. It introduces a third credential plane and reuses
everything else:

```
external agent ── OAuth/device ──▶ connect/oauth.controller  (issue)
                ── REST ─────────▶ connect/agent.controller  (act)
                ── MCP ──────────▶ connect/mcp.controller    (act)
                                    │
              AgentTokenGuard → DelegationEngine → ActionExecutor
                                    │            │
                          ConnectGrant scopes    existing services
                                    │            (user = delegating user)
                                    ▼
                 ConnectActionRequest (approval)  AuditLog + AgentActivity
                                    │
                          webhooks ◀── outbox fan-out → WebhookDelivery (queue)
```

**Principles enforced structurally**
- No new credential is ever a password — tokens are random strings,
  stored sha256 only, `oi_at_`/`oi_rt_` prefixed like `oi_live_`.
- `AgentTokenGuard` resolves token → grant → **loads the real user**
  into `request.user` + sets `request.agent = {agentId, grantId,
  scopes}`. Services see a normal user request; every existing
  ownership/visibility/restriction/standing check applies unchanged.
- **Double authorization** — a route passes iff (a) grant covers the
  action scope AND (b) the delegating user could perform it. Agents
  can never exceed their user's authority: there is no
  `SUPER_ADMIN`-style bypass for the agent plane.
- Mutations route through a bounded **action catalog** — a scope-to-
  service-call registry — not arbitrary endpoint access. Read scopes
  can map to existing public/user endpoints; writes go only through
  catalog entries that wrap specific service methods.
- Every agent mutation stamps `via:` agent metadata into `AuditLog`
  and writes an `AgentActivity` row — the user can always answer
  "what did my agent do?"

### Components
1. **OAuth authorization service** — OAuth 2.1 auth-code + PKCE.
   `/v1/oauth/authorize` (consent in web app), `/oauth/token`,
   `/oauth/introspect`, `/oauth/revoke`. Access tokens short-lived;
   refresh rotates (reuse the session-family pattern).
2. **Device authorization service** — RFC 8628:
   `/oauth/device/code` issues `device_code`+`user_code`; user enters
   the code on `/connect/authorize-device`; agent polls `/oauth/token`
   (`urn:ietf:params:oauth:grant-type:device_code`).
3. **Agent identity management** — `ConnectAgent` registered by a
   developer user (org support later): name, description,
   `client_id` (`oi_agent_` prefix), hashed secret, redirect URIs,
   status, per-agent rate/quota — same mint/store/revoke discipline
   as `OrgApiKey`.
4. **Delegated permission engine** — `ConnectGrant`
   (user↔agent, `scopes[]`, expiry, revokedAt) + a scope registry
   (`common/connect/scopes.ts`) mapping `SCOPE → {actions, reads,
   approvalClass}` — the single source of truth both guard and
   catalog enforce.
5. **Agent action execution service** — `ActionExecutor`: resolves
   action → scope → approval class → calls the *existing* service
   method with the delegating user — never a parallel write path.
   Idempotency: `actionId`/`Idempotency-Key` header → dedupe.
6. **Human approval workflow** — consent grant (scopes) is the base
   authorization; `APPROVAL`-class actions create
   `AgentActionRequest` (PENDING→APPROVED/REJECTED/EXPIRED) + notify
   the user via existing notifications; agent polls/webhooks get the
   decision.
7. **Background task orchestration** — `AgentTask` rows for
   multi-step/scheduled work (e.g. "monitor area, draft report");
   executed by a BullMQ `connect` queue + `ConnectWorker` — this is
   also where the missing media-worker pattern gets its template.
8. **Webhook/event subscriptions** — `WebhookSubscription`
   (grantId, `eventTypes[]` from the outbox vocabulary, url, secret);
   outbox relay gains a fan-out that enqueues `WebhookDelivery`
   (HMAC-SHA256 signature header, retry/backoff, dead-letter). One
   code path, no parallel event bus.
9. **Agent activity & audit** — `AgentActivity` per-request log
   (like `ApiUsageLog` + action semantics: action, scope, target,
   status, ms, approvalId?) + `AuditLog` entries `connect.*` for
   lifecycle events + per-action ledger rows the user can list.
10. **REST API** — two surfaces (see §4).
11. **MCP server** — streamable-HTTP transport at
    `POST /v1/connect/mcp` inside apps/api (one new dep:
    `@modelcontextprotocol/sdk` — the only new framework). Tools are
    generated from the action catalog — no second business layer:
    `tools/list` enumerates granted actions, `tools/call` funnels
    through `ActionExecutor` identically to REST.

## 3. Database changes (migration 54)

New models (naming follows existing snake_case maps):

```prisma
model ConnectAgent {         // registered external agent identity
  id, ownerUserId, name, description?, clientId @unique,   // oi_agent_…
  clientSecretHash, redirectUris String[], status          // ACTIVE|SUSPENDED|REVOKED
  ratePerMin, dailyQuota, createdAt, revokedAt, ...
}
model ConnectGrant {         // user delegation
  id, agentId, userId, scopes String[], status             // ACTIVE|REVOKED|EXPIRED
  grantedAt, expiresAt?, revokedAt?, lastUsedAt?,
  @@unique([agentId, userId])   // one live grant per pair
}
model ConnectAuthCode {      // OAuth auth codes — short-lived, single-use
  id, grantId, agentId, userId, codeHash @unique, scopes,
  redirectUri, codeChallenge, codeChallengeMethod, expiresAt, consumedAt?
}
model ConnectToken {         // hashed bearer + refresh rotation
  id, grantId, accessTokenHash @unique, refreshTokenHash? @unique,
  scopes String[], expiresAt, refreshExpiresAt?, revokedAt?, replacedById?
}
model ConnectDeviceCode {    // RFC 8628
  id, agentId, deviceCodeHash @unique, userCode @unique,
  status PENDING|APPROVED|DENIED|EXPIRED, userId?, expiresAt, pollIntervalSec
}
model AgentActionRequest {   // human approval workflow
  id, grantId, agentId, userId, action, payload Json, reason?,
  status PENDING|APPROVED|REJECTED|EXPIRED|EXECUTED|FAILED,
  decidedById?, decidedAt?, resultIdempotencyKey @unique, result Json?
}
model AgentTask {            // background orchestration unit
  id, grantId, agentId, kind, payload Json,
  status QUEUED|RUNNING|COMPLETED|FAILED|CANCELLED,
  attempts, runAt, lastError, createdAt, completedAt
}
model WebhookSubscription {  // per-grant event push
  id, grantId, url, secretHash, eventTypes String[],
  status ACTIVE|PAUSED|DISABLED, consecutiveFailures, createdAt
}
model WebhookDelivery {      // at-least-once, retryable
  id, subscriptionId, outboxEventId, payload Json, status
  QUEUED|DELIVERED|FAILED|DEAD, attempts, lastError, deliveredAt?
}
model AgentActivity {        // request-level agent ledger
  id, agentId, grantId, userId, action, scope, targetType?, targetId?,
  statusCode, ms, ip?, createdAt
  @@index([userId, createdAt]); @@index([agentId, createdAt])
}
```

## 4. API endpoint inventory

**User-facing management (`/v1/connect`, session auth):**
- `GET /agents` — agents I authorized / agents I own
- `POST /agents` + `PATCH/DELETE /agents/:id` — developer registry
- `GET /grants`, `POST /grants/:id/revoke` — my delegations
- `GET /actions?status=pending` + `POST /actions/:id/decide` — approvals
- `GET /activity` — my agent activity feed
- `POST /webhooks`, `DELETE /webhooks/:id`, `POST /webhooks/:id/test`

**OAuth (`/v1/oauth`, mixed auth):**
- `GET /authorize` (web consent handoff), `POST /token`,
  `POST /introspect`, `POST /revoke`, `POST /device/code`,
  `GET /device/approve` (user enters user_code)

**Agent plane (`/v1/agent`, `AgentTokenGuard`):**
- `GET /me` — grant + scopes + delegating-user public identity
- `POST /actions/:action` — execute a catalog action
- `GET /actions`, `GET /actions/:id` — pending/result polling
- `GET /tasks` + `POST /tasks` — orchestrated work
- Read routes: mirror of the user's permitted read surface via
  read-scopes (initial set: `intel:read`, `map:read`, `feed:read`,
  `notifications:read`, `search:read`) — reuse existing services.
- `POST /mcp` — MCP streamable-HTTP endpoint (JSON-RPC)

**Admin (`/v1/admin/connect`):** agent registry, suspension,
grant revocation, activity/audit, webhook health — PLATFORM tier
writes, STAFF_READ reads, `connect.*` audit actions.

## 5. Service/module structure

```
apps/api/src/modules/connect/
  connect.module.ts
  oauth.service.ts            // code exchange, token mint/rotate/revoke
  oauth.controller.ts         // authorize/token/introspect/revoke/device
  agent-token.guard.ts        // Bearer oi_at_ → grant + user + scopes
  delegation.service.ts       // grant CRUD + scope resolution
  scope-registry.ts           // scope → actions/reads/approval map
  action-executor.service.ts  // catalog dispatch into existing services
  action-catalog.ts           // action definitions + service bindings
  approval.service.ts         // AgentActionRequest lifecycle + notify
  tasks.service.ts            // AgentTask + BullMQ connect queue
  webhook.service.ts          // subscriptions + delivery + signing
  agent.controller.ts         // agent plane routes
  mcp.controller.ts           // MCP transport → ActionExecutor
  admin.controller.ts         // oversight
apps/web/app/(app)/connect/   // consent screen, device entry,
                              // my agents + activity, approvals
apps/admin/app/(panel)/connect/  // oversight section
```

## 6. Security architecture

- **Credentials** — all secrets sha256-stored, single-show plaintext,
  `oi_agent_`/`oi_at_`/`oi_rt_` prefixes; PKCE required for public
  clients; `client_secret` only for confidential clients.
- **Dual-authority** — scope check (grant) + user-authority check
  (existing service). An agent for `USER` can never reach staff paths.
- **Bounded surface** — actions are an explicit registry; unknown
  actions 400; `forbidNonWhitelisted` DTOs apply unchanged.
- **Rate/quota** — Redis counters per token (reuse the ApiKeyGuard
  counter pattern): per-minute, per-day, per-agent ceilings +
  per-action-class caps for write scopes.
- **Approval classes** — `CONSENT` (grant covers it: reads, drafts,
  bookmarks) vs `APPROVAL` (visible-world writes: publish, validate,
  corroborate, comment — pending until the user approves, or
  optionally "auto-approve low-risk" per grant flag). Reputation-
  priced actions always run the normal ledger path — the integrity
  engine already guards automation abuse (hold/flags apply to
  agent-authored contributions identically).
- **Revocation** — grant revoke → token family dead at next lookup;
  webhook secrets rotatable; approvals expire.
- **Webhooks** — HMAC-SHA256 `X-Intel-Signature` over the payload;
  secret shown once; delivery retry with backoff → DEAD → webhook
  auto-PAUSED after N consecutive failures.
- **Audit** — `AuditLog` for grant/token/approval/registry changes;
  `AgentActivity` per request; `connect.*` action namespace.
- **Non-bypass guarantee** — `ActionExecutor` calls service methods
  with `{user}` identical to an HTTP call; it is the ONLY agent→domain
  path. Agents never receive sockets, sessions, passwords, other
  users' private data, or staff endpoints.

## 7. Implementation dependencies

- `@modelcontextprotocol/sdk` (npm) — **the only new dependency**;
  everything else (bullmq, ioredis, S3, socket.io) is already in-tree.
- Existing hooks reused: `outboxEvent` writes (agent actions emit
  the same domain events), `AuditLog`, Redis counters, presign flow,
  `ResponseInterceptor` envelope, cursor pagination.
- Web: consent + approvals pages in `apps/web`; admin: new panel
  section; contracts: scope/action types in `api-contracts`.

## 8. Integration risks

| Risk | Mitigation |
|---|---|
| Agent actions priced by the reputation ledger enable farming | contributions through agents carry `viaAgentId` metadata; integrity engine already gates (holds/flags); optionally exempt agent-authored rows from streak/multiplier eligibility — decision D4 |
| `ActionExecutor` drift — services grow params agents shouldn't set | catalog whitelist-maps payloads per action; no pass-through of raw request bodies |
| BullMQ consumer process — none found in-repo | CONNECT ships `ConnectWorker` as an explicit nest worker entry (`main-worker.ts`) or inside-process worker; confirm dev/prod topology (A4) |
| Token/table growth — `AgentActivity` per-request | same discipline as `ApiUsageLog` (lean rows, indexed windows) |
| MCP transport in-process vs separate | start with `POST /connect/mcp` in apps/api; extract later if load demands |
| Consent screen is a new privileged UI surface | reuse web app auth + CSRF-safe POST flow; authorize endpoint only issues codes for session-authed users |
| Grant scope creep | scope registry is the single enumeration; admin surface reviews grants |
| Back-compat | zero changes to existing routes/services signatures required — all additive |

## 9. Recommended implementation order

1. **Schema (migration 54)** + `ConnectAgent` registry + developer CRUD
2. **Delegation core** — `ConnectGrant`, scope registry, OAuth
   auth-code+PKCE + device flow, consent screen (web)
3. **`AgentTokenGuard` + `ActionExecutor`** with a small read-first
   catalog + one write action (report draft) proving the pipeline
4. **Approval workflow** + notifications + `AgentActivity`
5. **REST agent plane** — full action catalog + management API
6. **Webhooks** — outbox fan-out + delivery worker (BullMQ `connect`
   queue + `ConnectWorker`)
7. **MCP transport** — tools generated from the catalog
8. **Admin oversight** — `/admin/connect` + web "My agents" UX polish
9. Audit/hardening pass mirroring P17's shape (adversarial specs:
   forged scopes, token replay, revoked-grant race, approval bypass)

## Assumptions requiring confirmation

- **A1.** Agent credentials are registered per *developer user* (orgs
  later), not under the existing `Organization`/`OrgApiKey` commercial
  plane — confirmed?
- **A2.** MCP transport lives inside `apps/api` (`POST /v1/connect/mcp`
  streamable-HTTP) rather than a separate service — confirmed?
- **A3.** Approval classes: CONSENT covers reads + drafts + bookmarks;
  APPROVAL gates publish/validate/corroborate/comment — confirm the
  boundary (or make publish auto-approve per-grant flag).
- **A4.** No BullMQ `Worker` exists in-repo (media queue producer
  only) — is a worker process already deployed elsewhere, or should
  CONNECT introduce the first one?
- **A5.** Reputation pricing for agent-authored contributions: same
  pricing with `viaAgent` metadata (recommended — integrity engine
  already covers abuse) vs discounted/exempt?
- **A6.** CONNECT is an authorization *issuer* only — OUR INTEL does
  not consume third-party IdPs for user login (unchanged).

---

## Shipped — CONNECT-03 (connection experience)

The three grant flows + the user-facing connection surface (migration 55
`connect_auth_flows`):

- **A. Browser OAuth (2.1 + PKCE)** — `GET /v1/connect/oauth/authorize-info`
  validates client/redirect/scopes/PKCE-S256 for the consent screen;
  `POST /v1/connect/oauth/decide` mints a grant (or reuses a live one —
  suspended grants are refused) plus a **single-use, 10-minute, sha256-stored**
  `ac_` code; `POST /v1/oauth/token` exchanges it (redirect + S256 verify —
  a wrong verifier **consumes** the code, no brute-force retries), handles
  `refresh_token` rotation with reuse detection, and
  `grant_type=urn:ietf:params:oauth:grant-type:device_code` polling.
  `POST /v1/oauth/revoke` is idempotent and never reveals whether a token
  existed; `POST /v1/oauth/introspect` reports active + scopes.
- **B. Device authorization (RFC 8628)** — `POST /v1/oauth/device/code`
  issues a hashed `dc_` device code + human-typable `OI-XXXX-XXXX` user code
  (10min TTL, 5s interval enforced via `slow_down`, 120-poll cap, ≤5 pending
  per agent). User side: `POST /v1/connect/device/lookup` binds the reviewing
  account on first sight (wrong-user attempts are audited), `POST /v1/connect/device/decide`
  approves (establishes/reuses the grant) or denies — the poller sees the
  RFC-correct `access_denied`. Consumed codes return `invalid_grant`.
- **C. Developer credentials** — `POST/DELETE /v1/connect/agents/:id/secret`
  mint/revoke a single-show `oi_sk_` (sha256-only); agents carrying a
  `clientSecretHash` are **confidential clients** — token/device calls require
  the secret, mismatches are audited. `PUT …/redirect-uris` manages the
  exact-match allowlist (https or localhost only).
- **Frontend** — `/connect` (connected agents w/ status, last-activity,
  expiry, permission chips + editor, disconnect/resume; agent directory with
  a scope-picker connect flow; developer registration + secret + redirect-URI
  tools; pending approvals; activity feed), `/connect/authorize` (consent:
  agent identity + plain-language scope review + approve/deny → redirect
  with `state` echoed), `/connect/device` (code entry, deep-link `?code=`,
  review + approve/deny). Nav entry "Connect AI".
- **Plumbing** — the global exception filter now surfaces RFC `{error,
  error_description}` bodies verbatim (sentinel-gated — platform `ApiErrorBody`
  contract unchanged elsewhere), and `scopes` query params normalize from
  repeated/comma/space-delimited forms.
- **Specs** — `oauth.service.spec.ts` (23): PKCE verify + consume-on-miss,
  single-use/expiry/agent-binding, state echo, denied→access_denied,
  poll-rate + cap + expiry, pending-cap, secret mint/auth/revoke, family
  kill on refresh replay, grant reuse on both approve paths.

---

## Shipped — CONNECT-04 (permission profiles)

Granular canonical scope taxonomy + five presets + a three-tier approval
ladder. **No migration** — the registry is code-level; permission rows
already persisted the needed fields.

- **Canonical scopes** (`scope-registry.ts`) — `intel:read/search/research`,
  `reports:read/create/update/corroborate/confirm-eyewitness/evidence`,
  `comments:read/create`, `reactions:create`, `bookmarks:create`,
  `collections:create/update`, `locations:read/follow`, `topics:follow`,
  `routes:monitor`, `notifications:receive`, `tasks:create/manage`,
  `profile:read`, `feed:read`, `webhooks:manage`. Naming corrected from the
  brief: `reports.corrobate` → `reports:corroborate`,
  `reports.confirm_eyewitness` → `reports:confirm-eyewitness`; dot notation
  → colon, matching the existing registry.
- **Aliases** — legacy CONNECT-02 keys (`intel:comment`, `intel:publish`,
  `map:read`, `search:read`, `notifications:read`, `intel:evidence`,
  `intel:draft`, `intel:corroborate`, `intel:validate`) resolve to canonical
  keys at every boundary — `checkScope`/`approvalRequired` canonicalize
  BOTH sides, so planted legacy rows still answer canonical checks. New
  writes are always canonical; alias+canonical duplicates collide loudly.
- **Risk tiers** — `AUTO` (reads/low-risk writes), `APPROVAL` (each call
  raises a ConnectApproval), `RESTRICTED` (`reports:create`,
  `reports:update`, `webhooks:manage` — approval can never be removed).
  Floors are enforced at write time: `approvalRequired:false` on a floored
  scope → 400. Users may only *raise* floors (any AUTO scope can be
  promoted to per-call approval).
- **Presets** — `observer` ⊂ `research_assistant` ⊂ `community_assistant`
  and `reporting_assistant` (both extend research); `personal_intel_agent`
  is the custom flag — it requires an explicit scope list.
  `GET /v1/connect/profiles` resolves each preset to full scope detail.
- **`applyPreset` is grant-only** — it enables the preset's scopes at
  registry floors and never: disables scopes outside the preset, lowers a
  user-raised approval, or touches a dead connection. Verified live:
  observer→15-scope reporting upgrade; `reports:create` floor refusal;
  raised `reactions:create` floor surviving an observer re-apply.
- **`revalidate`** (`POST /v1/connect/connections/:id/revalidate`) —
  permission rows are authoritative; recomputes `authorizedScopes`, repairs
  drift, audits `connect.permissions.revalidated`, returns `{drifted}`.
- **Frontend** — `/connect` connect-flow now picks a preset (resolved-scope
  preview chips with tier marks; Personal = full custom checkboxes);
  each live connection has an "Apply preset…" selector; permission editor
  labels restricted floors "(always needs approval)".
- **Specs** — `permissions.spec.ts` (10): preset unions/inheritance, floor
  refusal + raising, alias canonicalization both directions, grant-only
  preset semantics, owner-only/dead-connection refusal, drift repair,
  disable/revoke denial.

## CONNECT-05 — Central action engine (shipped)

- **`actions.registry.ts` — the bounded catalog (50 actions, 5
  categories).** Every action declares: `id`, `category`, `description`,
  `requiredScope` (canonical CONNECT-04 key), `riskLevel` (derived),
  `resourceType`, a strict `validate` (whitelist — unknown keys dropped,
  typed bounds enforced) and a `run` handler that calls the SAME domain
  services the first-party app uses (`SearchService`, `IntelService`,
  `MapService`, `InteractionsService`, `SocialService`, `IncidentsService`,
  `CollectionsService`, `EvidenceService`, `VerificationService`,
  `NotificationsService`, `ConnectTasksService`) with the delegating
  user's context. No provider-specific branches — ChatGPT/Claude/Gemini
  share this one engine.
- **`ConnectActionsService` — the pipeline:**
  resolve action (`UNKNOWN_ACTION`) → `checkScope` per call
  (`SCOPE_DENIED` + DENIED ledger row — a permitted action can never
  reach another action's scope) → strict validation → idempotency replay
  (`connect_activities.idempotency_key`, unique per connection —
  migration 56; conflict across actions → `IDEMPOTENCY_CONFLICT`) →
  per-connection rate budget (120/min, Redis) → approval gate →
  domain handler → SUCCEEDED ledger row (+stored result, 64KB cap) →
  structured response `{executionStatus, executionId, action, category,
  resourceType/Id, approvalId, result}`.
- **Approval gate** — approval-floored scopes (registry tier or
  user-raised) return `PENDING_APPROVAL` with a payload-bound
  `ConnectApproval` (`{action, input}`). Execution with `approvalId`
  verifies: same agent+connection+user, not expired, status APPROVED,
  **deep-equal input** (`APPROVAL_MISMATCH` + DENIED row), and
  **single-use** (`consumedAt` stamp → `APPROVAL_CONSUMED`). Verified
  live end-to-end.
- **Honest failure** — handler throws → FAILED ledger row + the real
  error propagates; replaying the key surfaces `EXECUTION_FAILED`, never
  a fabricated success.
- **Endpoints** (agent plane, `Bearer oi_at_`):
  `GET /v1/agent/actions` (catalog personalized — granted +
  approvalRequired per action), `POST /v1/agent/actions` (execute),
  `GET /v1/agent/actions/:id` (stored execution, connection-scoped).
- **Machine codes** — `AllExceptionsFilter` now passes through explicit
  SCREAMING_SNAKE `code` fields (SCOPE_DENIED, UNKNOWN_ACTION,
  APPROVAL_MISMATCH, APPROVAL_CONSUMED, APPROVAL_EXPIRED,
  IDEMPOTENCY_CONFLICT, EXECUTION_FAILED, RATE_LIMITED) — gated regex,
  platform error contract unchanged elsewhere.
- **Module wiring** — `exports` added to social/incidents/collections/
  evidence/map/search/notifications so ConnectModule consumes the real
  services; no second DI paths.
- **Specs** — `actions.spec.ts` (20): per-category handler coverage,
  scope denial + ledger, cross-permission bypass refusal, strict
  validation, idempotent replay + conflict, honest failure, approval
  lifecycle (pending → bound → consumed → mismatch → cross-connection
  injection refused), connection-scoped execution reads.

## CONNECT-06 — MCP server (shipped)

- **Transport** — `POST /api/v1/connect/mcp`, Streamable HTTP via
  `@modelcontextprotocol/sdk` 1.32.3, **stateless mode**
  (`sessionIdGenerator: undefined`) — any replica, no session affinity;
  `enableJsonResponse` serves plain-JSON and SSE-framed clients alike.
  GET/DELETE delegate to the SDK (405/no-op per spec). Providers that
  only speak stdio can bridge through a local proxy at this endpoint.
- **Auth** — the SAME agent plane: `Bearer oi_at_` → AgentTokenGuard →
  full authority context (agent + grant + real user). Unauthenticated →
  401. RFC 9728 protected-resource metadata served version-neutral at
  `/api/.well-known/oauth-protected-resource`.
- **Tools — 33 registered** (`mcp.tools.ts`), each a thin adapter over a
  CONNECT action id: 9 intelligence, 8 community, 6 reporting,
  7 personal, 3 native account tools (`get_connection_status`,
  `get_agent_permissions`, `get_agent_activity` — introspection only,
  they reveal what the token already proves). Zod input schemas enforce
  shapes at the protocol edge (SDK `isError` result on bad args); the
  engine re-validates authoritatively. Every tool accepts `approvalId`
  + `idempotencyKey`.
- **Zero duplicated logic** — tool handlers call
  `ConnectActionsService.execute` — same scope checks, approval ladder,
  idempotency, rate limits, activity ledger as the REST plane.
- **Response mapping** — SUCCEEDED → structuredContent + text;
  `PENDING_APPROVAL` → structured payload + human guidance with the
  approvalId retry contract (single-use, input-bound); `SCOPE_DENIED` →
  `isError` + `howToAuthorize` remediation (where the user grants the
  scope — agents can never self-grant).
- **Server instructions** tell clients: reads run immediately, gated
  tools pend, never claim success unless SUCCEEDED, check permissions
  before acting.
- **Tool annotations** — readOnlyHint/idempotentHint derived from the
  scope tier; `_meta` carries requiredScope + approvalGated.
- **Defect fixed** — `ConnectTasksService.create` hard-asserted
  `tasks:manage`, breaking `personal.route_monitor` on a routes-only
  grant; `create` now accepts an explicit `requiredScope` (default
  `tasks:manage`, route monitor passes `routes:monitor`).
- **Specs** — `mcp.spec.ts` (12): real protocol round-trips via
  InMemoryTransport — tools/list completeness, engine execution +
  ledger, scope denial guidance, zod rejection, approval lifecycle,
  idempotent replay, account tools, report + verification + monitor
  flows.
- **Live-verified** — initialize, tools/list (33), get_connection_status,
  search_reports (real data), SCOPE_DENIED + guidance, PENDING_APPROVAL,
  unauthenticated 401.

## CONNECT-07 — Conversational report filing + provenance (shipped)

- **ReportProvenance** (migration 57) — `intel_reports.authored_via`
  (HUMAN / AI_ASSISTED / AI_PREPARED_HUMAN_APPROVED / AGENT_SUBMITTED) +
  `author_agent_id` FK → connect_agents. **Server-stamped only** — the
  draft insert + publish write it from the trusted caller context; no
  request field can claim HUMAN.
- **Stamping points** — `intel.createDraft(user, dto, provenance?)` stamps
  `AI_ASSISTED` when invoked through the action engine;
  `intel.publish(id, user, provenance?)` finalizes:
  agent+approval → `AI_PREPARED_HUMAN_APPROVED`, agent without approval →
  `AGENT_SUBMITTED`, human publishing an AI_ASSISTED draft →
  `AI_PREPARED_HUMAN_APPROVED`. The executor now hands handlers `meta`
  `{approved, approvalId}` — provenance facts, not input.
- **`intel.list_categories`** action (`intel:read`) →
  `CategoriesService.listActive` — agents classify against the real
  taxonomy, never an invented category. MCP tool `list_categories`.
- **Enriched submit response** — `{reportId, publicRef, status,
  publicationStatus, verificationStatus, url, provenance, report}` —
  the conversational STEP 9 payload.
- **MCP server instructions** now carry the 9-step filing workflow:
  understand → ask for missing info (never invent) → list_categories →
  check_duplicate_reports → prepare_report → show draft → submit_report
  with approvalId → report ref/status/url — plus explicit anti-fabrication
  rules (no invented testimony, locations, dates, evidence).
- **Evidence** — `attach_report_evidence` + `reporting.sign_evidence_upload`
  reuse the existing evidence/media pipeline (presign → submit with
  provenance fields) post-publish.
- **Verified live** — draft → `AI_ASSISTED` + agent id in DB → publish
  gate refused an incomplete draft honestly (FAILED row, approval not
  consumed) → area added → publish → `AI_PREPARED_HUMAN_APPROVED`,
  `OI-2027-0008` PUBLISHED, enriched response payload.

## CONNECT-08 — Intelligence validation & corroboration stack (shipped)

Four distinct layers, none of which can manufacture credibility — only
staff `verification.decide()` transitions official status, and no agent
action binds to it.

- **Layer 1 — AI-assisted assessment** (`agent_assessments`, migration 58).
  `verification.assess` (scope `verification:assess`, AUTO tier) records a
  labelled analysis: summary ≥40 chars, stance (SUPPORTS/CONTRADICTS/
  INCONCLUSIVE/NEEDS_INFO), structured findings (contradictions,
  missingInfo, relatedReportIds, sourceHints). agentId/connectionId/userId
  stamped from the credential. CONTRADICTS → AI_FLAG human review
  (idempotent while open). Rate-limited 20/hr.
- **Layer 2 — independent-source registry** (`independent_sources`).
  `verification.register_source` (scope `verification:sources`, APPROVAL
  floor) records url, publisher, publishedAt, server-stamped retrievedAt,
  excerpt ≥20 chars, relationship. Dedupe on normalized urlKey per report
  (tracking params stripped) — repeat filings return `duplicate:true`.
  CONTRADICTS → DISPUTED_SIGNAL review. A supporting source NEVER verifies
  a report — the response says so. Rate-limited 15/hr.
- **Layer 3 — user eyewitness confirmation** — `intel_confirmations.
  via_agent_id` provenance. Agent-filed FIRSTHAND_EYEWITNESS requires the
  user's own statement ≥40 chars (validator + service both enforce) AND a
  human approval whose payload shows the exact testimony. Self-confirmation
  still 403s. Human path unchanged.
- **Layer 4 — platform verification** — read-only for agents:
  `verification.progress`/`explain` (now includes source + assessment
  tallies as labelled signals) and `verification.history` — one audit
  trail over decisions, reviews, confirmations (viaAgent provenance),
  sources and assessments, each stream labelled HUMAN / AI_ASSISTED /
  AI_ASSISTED_ASSESSMENT / AI_PREPARED_HUMAN_APPROVED.
- **Corroboration request** — `intel_reports.corroboration_requested_at`;
  `verification.request_corroboration` (reports:corroborate floor) flags
  UNVERIFIED reports, idempotent, refuses verified/disputed.
- **Anti-manipulation** — assessments/sources/confirmations write NO
  verificationStatus, decision, reputation or contribution rows;
  contradictions route to human review queues; per-user rate limits;
  URL dedupe; min-length analysis/excerpt/statement requirements.
- **MCP** — 7 new tools (assess_report, list_assessments,
  register_independent_source, list_independent_sources,
  confirm_eyewitness, request_corroboration, get_verification_history —
  41 total) + four-layer doctrine in server instructions.
- **Verified live** — SUPPORTS+CONTRADICTS assessments filed, AI_FLAG
  review queued, source dedupe on UTM variant, thin/self eyewitness
  refused, real eyewitness filed with via_agent_id, history + explain
  carry the labelled signals.

## CONNECT-09 — Route intelligence (shipped)

Corridor analysis for journeys — "what's happening along my route" — with
honest routing, privacy-tiered geometry and labelled findings.

- **`modules/routes/`** — `RoutingService` (OSRM adapter over
  `ROUTING_OSRM_URL` + `StraightLineRoutingProvider` fallback; engine
  failure degrades honestly — `degraded:true` + straight-line geometry,
  never an error), `RoutesService` (endpoint resolution → route →
  corridor sweep → classify → rollup), `RoutesController` (v1 `/routes`
  CRUD + `/routes/analyze`). `liveTraffic` is `false` in every response —
  no traffic provider is integrated and nothing claims otherwise.
- **Endpoints** — `point` (raw coords, agent-gated on the independent
  `locations:precise` scope), `locality`/`adminArea`/`landmark`
  (centroids via `locations:read`), `geoFollow` (the user's saved
  locations), or a `saved_routes` row (`routeId`, user-owned).
- **Corridor query** — single PostGIS sweep: `LINESTRING` from the route
  geometry, `ST_DWithin(public_location, line, corridorM)`, lifecycle +
  restricted-country filters, category-key whitelist, distance-ordered,
  200 cap. Confirmation/conflict tallies joined in one pass.
- **Classification** — keyword kind rules (flooding, road_closure,
  protest, accident, security, infrastructure, traffic) with category
  fallback; severity HIGH/MEDIUM/LOW; proximity ON_ROUTE/ADJACENT/NEARBY;
  signals array carries the verification state plus RESOLVED, OUTDATED
  (>96h default) and CONFLICTING (conflicting confirmations or
  CONTRADICTS sources — CONNECT-08 data reused); `independentReports`
  surfaces confirmation counts. Rollup: CLEAR → MINOR → SIGNIFICANT →
  SEVERE (any HIGH on-route). Stale/resolved never score and are hidden
  unless `includeStale`.
- **Privacy** — first-party sees full geometry; agents without
  `locations:precise` get geometry + endpoints snapped to ~100m
  (`generalized:true`). Coord endpoints 403 with SCOPE_DENIED guidance.
- **Saved routes** — `saved_routes` (migration 59): name, labels,
  endpoints, waypoints, corridorKm; 50/user cap, user-owned reads.
- **Actions + MCP** — `routes.analyze` (`routes:analyze` AUTO — the
  secondary `locations:precise`/`locations:read` checks run inside the
  handler), `routes.saved` (`routes:read`), `routes.save`/`routes.delete`
  (`routes:monitor` APPROVAL floor). 4 MCP tools (analyze_route,
  get_saved_routes, save_route, delete_route — 45 total) + route
  workflow in server instructions (never claim live traffic; prefer
  named places when precise is denied).
- **Frontend** — `/routes`: named-place endpoint pickers (geography
  search, explicit "My location" opt-in only), saved-route chips,
  corridor slider, MapLibre route line + corridor + alternatives
  (dashed) + severity-coloured markers, findings list with
  VerificationBadge + RESOLVED/OUTDATED/CONFLICTING signals + impact
  notes, disruption banner, save-route inline.
- **Verified live** — Lekki→VI corridor: 48 scanned, 5 active,
  SIGNIFICANT, findings classified (flooding HIGH, security HIGH).
  Saved-route analyze, approval-gated save (PENDING→APPROVED→SUCCEEDED),
  idempotent replay, point-endpoint SCOPE_DENIED without precise,
  generalized geometry for non-precise agents.

## CONNECT-10 — Personal intel routines + task orchestration (shipped)

Standing, agent-managed intelligence routines that run server-side on a
schedule — offline users unaffected. Built on `connect_tasks` (extended,
migration 60) rather than a parallel engine: every routine IS a task row
with `routineKind`, `recurrence`, `notify`, `state`, `cooldownUntil`,
`lastResult` + a `connect_task_runs` history table.

- **Six routine kinds** — `route_monitor` (rides RoutesService corridor
  analysis; alerts once per disruption *signature* at/above
  `minDisruption` floor), `neighbourhood_watch` (significant new reports
  in a locality/adminArea/landmark/geoFollow), `topic_monitor`
  (keyword/category sweep), `report_watch` (verification/incident/
  resolution transitions + confirmation-bucket growth on one report),
  `corroboration_scout` (UNVERIFIED reports near the user's saved
  places), `digest` (evening rollup near saved places). Executors only
  ever READ + notify — routines physically cannot publish or confirm.
- **Recurrence** — `once | interval | daily | weekly` with hour/minute,
  weekday allowlist, and IANA `tz` evaluated via Intl wall-clock math
  (DST-safe two-pass offset correction). `once` schedules `scheduledAt =
  now` — due immediately.
- **Scheduler** — `RoutineScheduler` mirrors `BriefingScheduler`: 60s
  tick, `due()` pulls QUEUED routines past their slot, atomic claim
  (`updateMany` QUEUED→RUNNING) makes multi-replica safe. Linear-backoff
  retries; 3 consecutive failures → FAILED + one SYSTEM notification
  (`routine-fail:{id}` dedupe). Success resets `attempts`.
- **Dedupe/cooldown** — executors return `notices[]` each with a
  `dedupeKey`; delivery rides `NotificationDispatchService.notify`
  (`routine:{taskId}:{key}` dedupe + the user's notification frequency
  prefs). `cooldownUntil` suppresses further notices for
  `cooldownMinutes` (default 120). `state` persists `seen` sets +
  baselines so repeated runs stay silent until something *changes*.
- **User control** — REST `GET/PATCH/POST/DELETE /v1/connect/routines`
  (+`/pause` `/resume` `/:id/history`, owner-scoped). Frontend `/connect`
  "Your routines" card: status badges, humanized schedules, next run,
  last-result summary + error, edit (name/notify/minDisruption/cooldown),
  pause/resume, history expansion, delete (soft CANCELLED — audit kept).
- **Agent surface** — `personal.create_routine` (`routines:manage`
  APPROVAL floor — the user confirms the standing watch),
  `personal.list_routines` + `personal.routine_history` (`tasks:manage`
  AUTO reads), `personal.update_routine` + `personal.delete_routine`
  (`routines:manage`). `personal.route_monitor` now delegates to the
  routine engine under `routes:monitor` and maps legacy taskTypes
  (`monitor.area`→neighbourhood_watch, `monitor.topic`→topic_monitor,
  `watch.incident`→report_watch) — legacy `{targetType,targetId}`
  payloads normalize to area fields at the validator.
- **MCP** — 5 new tools (create_routine, list_routines, update_routine,
  delete_routine, get_routine_history — 50 total) + routine doctrine in
  server instructions (confirm schedule+scope first, honest about what
  kinds exist). Tool defs gained `fixedInput` so monitor_route/
  monitor_location pin their legacy taskType.
- **Verified live** — create → PENDING_APPROVAL → approve → SUCCEEDED;
  scheduler tick ran a `once` scout (COMPLETED, "no saved locations" —
  honest); topic_monitor found the seeded flood report and delivered
  the SYSTEM notification; pause/DELETE via REST; SCOPE_DENIED without
  routines:manage; tools/list = 50.

### Defects found during spec/live runs — fixed
- `wallToUtc` subtracted the tz offset twice unconditionally — every
  non-DST-zone schedule landed early by the offset (Africa/Lagos → 1h).
  Now only re-corrects when the offset differs across the boundary.
- `attempts` was cumulative across successes — a routine with 3+ runs
  would FAILED on its next single failure. Success now resets the
  consecutive-failure counter.

## CONNECT-11 — Agent management dashboard (shipped)

The user-facing control surface for every delegated agent — three areas
plus a security block, all on `/connect`.

- **Connected agents** — existing card surface extended: permission
  profile label, per-scope chips (level + approval flag), permission
  editor, preset apply, **Re-validate** (re-syncs authorized_scopes
  against permission rows), **Suspend** (ACTIVE→SUSPENDED — grant and
  credentials survive but every scope check fails; resume restores),
  Disconnect (revoke — kills the credential family too).
- **Pending approvals** — `listMine` now enriches each row with the
  action catalog's `{category, description, scope, tier, resourceType}`.
  Cards show agent, action, description, scope + inferred target,
  reason, request/expires-ago, expandable full `actionPayload`, and a
  `high-risk` badge on RESTRICTED-tier actions — whose Approve button
  stays disabled until the user ticks an explicit confirmation.
- **Agent activity** — `GET /v1/connect/activity/timeline` merges three
  stores into one provenance-labelled feed: `connect_activities`
  (`metadata.approvalId` → AI_PREPARED_HUMAN_APPROVED else AI_DELEGATED),
  `connect_task_runs` joined to task+agent → SCHEDULED, and
  `audit_logs` connect.* → HUMAN (approval decisions → kind DECISION,
  the rest → SECURITY). Newest-first, capped at 200.
- **Security** — `GET /v1/connect/security-events` serves the owner's
  `connect.*` audit slice (grants, revocations, permission changes,
  decisions, credential rotations — rotate now audits too);
  `POST /v1/connect/connections/:id/suspend`;
  `POST /v1/connect/connections/revoke-all` (two-step confirm in UI)
  revokes every live grant + family and audits each + a summary event.
- **Verified live** — timeline carries all four provenance classes
  (delegated search, approved routine creation, scheduled routine runs,
  human decisions); suspend → agent calls get UNAUTHORIZED, resume
  restores; approval rows show RESTRICTED tier for reporting.submit;
  revoke-all killed 6 connections + credentials, reconnect revived the
  same rows.

## CONNECT-12 — Webhooks + event subscriptions (shipped)

Authorized agents receive signed OUR INTEL events over HTTP instead of
polling. Rides the existing outbox relay — no new queue.

- **Schema** — `connect_webhooks` (endpoint_url, secret_hash, events[],
  filters jsonb, precise, status, consecutive_failures, last_*_at) +
  `connect_webhook_deliveries` (event_id, payload, status
  QUEUED/RETRYING/DELIVERED/DEAD, attempts, next_attempt_at,
  response_status, error). `connect_connections.expires_warned_at` for
  the authorization-expiring sweep. Scopes: `webhooks:manage`
  (RESTRICTED — register/update/delete/test always pend approval),
  `webhooks:read` (AUTO — list/deliveries).
- **Fan-out** — `OutboxRelayService` gained a listener hook; each
  processed outbox event fans to `WebhooksService.fanOut` before typed
  handlers. fanOut maps platform event names to webhook types
  (`intel.report.created`→`report.created`, `connect.connection.*`→
  `agent.*`, `connect.task.*`→`agent.task_*`), applies geo/topic
  filters, dedupes on (event_id, webhook_id), strips precise coords
  unless `precise:true` AND the connection holds `locations:precise`,
  and drops payloads for diplomatic-restricted countries per-user.
  Emit gaps closed so every spec'd type has a source: correct/update →
  report.updated, requestCorroboration → report.needs_corroboration,
  incidents.create → incident.created, connection lifecycle →
  agent.connected/disconnected/permission_changed, routine terminal
  states → agent.task_completed/failed.
- **Delivery worker** — polls QUEUED/RETRYING rows past their slot,
  SSRF-aware signed POST: scheme allowlist + literal-IP block at
  registration, per-request DNS lookup pinning (custom `lookup`
  returning the resolved address only) so DNS-rebind can't smuggle a
  private target; dev loopback (`localhost`/127.0.0.1) allowed only
  for loopback endpoints. Signature `X-OI-Signature: t=<ts>,v1=<hmac>`
  over `timestamp.body` with per-webhook derived secret
  (`CONNECT_WEBHOOK_SECRET` master, plaintext shown once at
  registration, only sha256 stored) + `X-OI-Event`/`X-OI-Delivery`
  headers. Exponential backoff; DEAD after max attempts;
  consecutive-failure threshold auto-disables the webhook + notifies
  the owner. `agent.authorization_expiring` sweep fires once per
  connection off `expires_warned_at`.
- **Surfaces** — 6 actions (webhooks.register/list/update/delete/
  deliveries/test) under a new DEVELOPER category; 7 agent REST
  endpoints under `/v1/connect/agent/webhooks*`; user management
  endpoints on `connect.controller`; 6 MCP tools (56 total);
  `/connect` page Webhooks section (register, event picker, geo/topic
  filters, deliveries viewer, test, delete).
- **Verified live** — register → PENDING_APPROVAL → approve →
  SUCCEEDED, secret returned once; real `report.needs_corroboration`
  event → queued → worker POST → receiver captured body + headers,
  HMAC verified receiver-side; retry ladder exercised (IPv6 miss →
  attempt 2 DELIVERED, consecutive_failures reset); precise coords
  shipped under the precise+scope gate, omitted for area-only reports;
  dead endpoint → RETRYING + error + backoff + failure counter;
  webhooks.test → signed webhook.test hit; APPROVAL_MISMATCH on
  tampered replay; tools/list = 56.

## CONNECT-13 — Developer portal: "BUILD WITH OUR INTEL" (shipped)

The external-developer surface — registration, applications, agent
management, credentials, usage analytics, and interactive docs.

- **Schema** — `connect_developers` (org identity, status, staff
  `verified_at`), `connect_applications` (name/desc/website/logo,
  category, `requested_scopes` ceiling, `redirect_uris` ceiling,
  `environment` DEVELOPMENT|PRODUCTION, `rate_limit_per_min` override),
  `connect_agents.application_id` attach link, and
  `connect_usage_counters` — hourly (agent, endpoint, ok, fail) rollups.
- **DeveloperService** — profile register/update (suspend-aware), app
  CRUD validating scopes against the scope registry + URIs against the
  https/localhost rule, PRODUCTION promotion gated on staff
  verification, suspension cascading through `ConnectAgentsService`
  into connections + credentials, agent attach/detach with redirect-URI
  ceiling enforcement on both write sides (attach + setRedirectUris +
  ceiling shrink), and analytics aggregation (totals, per-day series,
  top endpoints, per-agent requests/connections, current-minute
  rate-limit consumption via Redis mget).
- **Usage accounting** — `AgentUsageInterceptor` on the agent + MCP
  controllers rolls every authenticated request into hourly counters
  (fire-and-forget upsert); the OAuth controller records token-endpoint
  calls by clientId. No per-request rows, no user data — the analytics
  surface counts connections, never lists them.
- **Rate limits** — per-connection agent-plane cap in AgentTokenGuard
  (`rl:agent:{conn}:{minute}` in Redis, app `rate_limit_per_min`
  override wins over `RATE_LIMIT_AGENT_PER_MIN`=240, fails open like the
  global guard). Verified live: 3/min override → 429s on the 4th+ call.
- **Credentials** — dev-app secrets mint `oi_sk_dev_…`, prod `oi_sk_…`;
  rotation/revocation unchanged (sha256-only storage, plaintext once).
- **Surfaces** — `/v1/connect/developer/*` (profile, applications CRUD,
  environment, status, attach/detach, analytics); admin oversight:
  developer list + `verify`, application list + status. Frontend
  `/developers` (profile + verified badge, app cards with env/status/
  scope ceiling, agent registry with secret mint-once/rotate/revoke +
  URI editor + attach, analytics with daily bars + top endpoints +
  per-agent rate-limit consumption, rate-limit card) and
  `/developers/docs` (sticky-nav interactive docs: quickstart, auth,
  OAuth+PKCE, RFC 8628 device flow, REST catalog, MCP, tools,
  permission tiers, error envelope, webhook signing verification in
  node+python, rate limits, example integrations, SDK contract
  guarantees). Nav entry "Build".
- **Verified live** — register → create app → promote blocked
  (unverified) → staff verify → PRODUCTION; dev vs prod secret
  prefixes; attach; redirect ceiling rejection; suspend → agent creds
  dead → reactivate → resume; usage counters + analytics + live
  rate-limit consumption.

## CONNECT-14 — External AI Provider Compatibility + Onboarding

Goal: ordinary users can attach a preferred assistant (ChatGPT, Claude,
Gemini, custom MCP, custom REST, automation platforms) without touching
developer surfaces. No provider business logic lives in the core agent
system — providers are pure descriptors + a provisioning path that
resolves to the same agent/grant/credential architecture.

- **Provider adapters** — `ProvidersService.catalog` returns six
  descriptors (transport, authModes, steps, capabilities, requirements,
  troubleshooting) with all URLs templated at request time
  (`{{mcp}}/{{api}}/{{web}}` — rendered in steps AND troubleshooting).
  `status` is honest: `supported` only where the provider's own
  mechanics are implemented end-to-end; Gemini is `manual` (the
  consumer app has no remote-MCP slot — the card says so and gives the
  CLI + REST-proxy paths). Spec-pinned so a regression can't overstate
  support.
- **CONNECT YOUR AI page** — `/connect/ai`: provider cards (monogram,
  tagline, honest status badge, expandable setup steps + requirements +
  capabilities + troubleshooting), permission-profile picker, Connect
  action → `POST /v1/connect/providers/:key/provision`. On success the
  banner reads "Your AI is now connected to OUR INTEL." with the live
  grant status, permission profile, last activity and a manage
  shortcut. A one-time modal reveals client_id / client_secret /
  access+refresh tokens with copy buttons. Linked from `/connect`.
- **Provisioning** — `provision` creates (or reuses) a provider-tagged
  agent owned by the user (`provider: 'chatgpt'|…`), registers the
  provider's known OAuth callbacks on the agent's allowlist (ChatGPT:
  `chatgpt.com/connector_platform_oauth_redirect`; claude.ai:
  `claude.ai/api/mcp/auth_callback`) so consent redirects pass the
  exact-match check, mints an optional `oi_sk_dev_` client secret
  (sha256 stored, plaintext once), and establishes a grant under the
  chosen preset. Idempotent — re-provisioning with a live grant rotates
  the credential pair instead of erroring (verified live: same agent,
  fresh pair, old family revoked).
- **Onboarding state** — `GET /v1/connect/providers/onboarding` merges
  the catalog with live state: user-owned provider agents + their
  connections, PLUS OAuth-consented grants to externally-owned agents
  (`developerId != user`) so a provider connecting through its own DCR
  client still shows Connected.
- **OAuth discovery + DCR** — RFC 8414
  `/api/.well-known/oauth-authorization-server` (issuer, consent-screen
  authorization_endpoint, token/registration/device endpoints, S256,
  auth methods, real scope list from CONNECT_SCOPES) alongside the
  existing RFC 9728 protected-resource metadata. RFC 7591-lite
  `POST /v1/oauth/register` — public dynamic client registration:
  validates https-or-localhost redirect URIs, supports
  `client_secret_post` + `none`, mints `agt_`/`oi_sk_` credentials owned
  by the seeded `connect-registry` system user (migration-seeded, keeps
  DCR clients out of user/developer surfaces), audits
  `connect.client.registered`.
- **Verified live** — catalog + onboarding; provision → ACTIVE grant
  with preset scopes → minted `oi_at_` authenticates on `/v1/agent/me`;
  re-provision rotates instead of erroring; chatgpt provision registers
  both OAuth callbacks (merged, deduped) + `oi_sk_dev_` secret; DCR
  returns RFC-shaped client metadata, row owned by connect-registry,
  rejects insecure URIs + unknown auth methods; AS metadata returns
  full endpoint map.

## 16. Transparent attribution (CONNECT-15)

Every contribution surface carries server-stamped provenance — the
platform decides what something IS, the client never asserts it.

- **Four categories** — `ReportProvenance`: `HUMAN`,
  `AI_PREPARED_HUMAN_APPROVED` (agent acted under a consumed approval),
  `AGENT_SUBMITTED` (delegated authorization, no approval), and
  `AGENT_SCHEDULED` (scheduler-triggered run — `ActionMeta.scheduled`,
  outranks `approved`).
- **Where it lands** — `authored_via` + `author_agent_id` on
  `intel_reports` (pre-existing), and now `comments`, `reactions`,
  `bookmarks`, `intel_revisions` (migration
  `20270222000000_agent_attribution`). `provenanceStamp()` in
  `interactions.service.ts` is the single derivation point;
  `actions.registry` passes `{agentId: ctx.agent.id, approved:
  meta.approved, scheduled: meta.scheduled}` into every community +
  reporting write. Input cannot carry provenance — strict validators
  strip unknown fields, and the stamp comes from `ctx`/`meta` only.
- **Publish finalization** — `intel.publish` resolves the final stamp:
  agent+approved → `AI_PREPARED_HUMAN_APPROVED`; agent alone →
  `AGENT_SUBMITTED`; scheduled → `AGENT_SCHEDULED`; a human publishing
  an `AI_ASSISTED` draft upgrades it to `AI_PREPARED_HUMAN_APPROVED`.
- **Serialization** — `REPORT_SELECT` returns `authoredVia` + a lean
  `authorAgent` card; comment/reply and incident-comment selects
  return the same; revisions include `authorAgent`.
- **Anonymity preserved** — `present()` strips `authorAgent` +
  `authorAgentId` alongside `author`/`authorId` on anonymous reports
  (the agent resolves to the author — leaving it would deanonymize);
  `revisions()` strips `editor` + `authorAgent` for anonymous reports
  the same way (fixes a pre-existing editor leak). The provenance
  *category* stays visible — only the identity is hidden.
- **Agent identity** — `GET /v1/connect/agents/:id/identity` is the
  public attribution card (name, provider, type, status, application,
  connection count). `agents.get` now selects explicit fields —
  `clientSecretHash` no longer leaves the service (was returned to any
  session user before).
- **Frontend** — `CommentData.attribution` renders a pill chip on
  comments (`/intel` + `/incidents` threads) and an attribution link on
  the report meta line; `/connect/agents/[id]` is the agent
  information view — what the agent IS, never private conversations.
- **Verified live** — agent like → `AGENT_SUBMITTED` row; approval-
  gated comment → `AI_PREPARED_HUMAN_APPROVED` + serialized
  `authorAgent` card on read; bookmark → `AGENT_SUBMITTED`;
  `reporting.update_report` → revision stamped
  `AI_PREPARED_HUMAN_APPROVED`; forged `authoredVia`/`authorAgentId`
  input stripped by validation; identity endpoint returns slim card;
  `agents/:id` no longer carries `clientSecretHash`.

## CONNECT-16 — Shared, auto-refreshing intelligence collections

Extends the existing `collections` module (previously owner-only
CUSTOM/WATCH lists) into the shared, agent-maintained surface the
"create a collection of X reports" flow needs.

- **Schema** — `Collection` gains `authoredVia`/`authorAgentId`
  (provenance), `refreshSpec` Json + `refreshIntervalMin` +
  `nextRefreshAt`/`lastRefreshAt` (auto-update). `CollectionItem` gains
  `addedVia`/`addedByAgentId`/`addedById`. New `collection_members`
  (`CollectionMemberRole`: `VIEWER` read-only, `EDITOR` adds/removes
  items; owner manages membership) and `collection_events` — the
  activity log (`created`, `items.added`, `items.removed`,
  `member.added`, `member.removed`, `refresh.configured`,
  `refresh.disabled`, `refresh.ran`, `refresh.failed`) each stamped
  with actor + optional agent.
- **Access** — `visibleCollection` resolves owner | member | PUBLIC;
  write paths gate on `OWNER`/`EDITOR`; sharing is owner-only
  (non-owners get the uniform 404). `list` returns owned + member-of;
  `get` returns `viewerRole` + `viewerId`.
- **Auto-update** — `refreshSpec` is a `SearchQuery` subset (q, geo,
  category, verification, incidentStatus, maxItems). `runRefresh`
  claims the row by atomically bumping `nextRefreshAt` (concurrent
  ticks can't double-run), searches the trailing 24 h, dedupes against
  current members, upserts items stamped `AGENT_SCHEDULED` + the
  collection's `authorAgentId` (or `HUMAN` when the set was
  human-created), and logs `refresh.ran`/`refresh.failed`.
  `CollectionsScheduler` sweeps due collections on a worker tick;
  `POST /v1/collections/:id/refresh/run` runs immediately (manual
  bypass, owner/EDITOR only).
- **Agent surface** — scope `collections:share` (APPROVAL floor —
  sharing carries the owner's name) plus `collections:read/create/
  update` (AUTO). Actions: `personal.create_collection`,
  `collection_add_item(s)` (bulk, ids or public refs, dedupe counted
  as `added`/`dupes`/`skipped`), `collection_remove_item`,
  `update_collection`, `collection_configure` (refresh spec),
  `collection_share`/`collection_unshare`, `collection_events`,
  `get_collection`, `list_collections`; matching MCP tools. All
  provenance-stamped through `ActionMeta`.
- **Frontend** — `/collections` rows expand into a detail panel:
  Reports (per-item add provenance + remove), Members (roles, share by
  handle, leave/remove), Auto-update (spec, interval, run-now,
  disable), Activity (event feed with agent attribution); attribution
  line + "auto-updates" badge on the list.
- **Verified live** — agent create → `AGENT_SUBMITTED`; bulk add via
  uuid + publicRef; cross-call dedupe (added 1/dupes 1); refresh
  configure → `nextRefreshAt` set; manual run → item re-added stamped
  `AGENT_SCHEDULED`; share → APPROVAL floor → EDITOR member; EDITOR
  cannot share (owner-only); VIEWER cannot add; public collection
  readable by non-members; events carry agent names.

## CONNECT-17 — Personal Intel Memory

A user-owned store of authorized personal context that external agents
read and write under delegated scopes — "Remember that I usually
commute between Lekki and Victoria Island" becomes an authorized
preferred route, not an inferred profile.

- **Reuse, not duplication** — memory links into existing systems
  rather than re-implementing them: `SavedRoute` (materialized when a
  ROUTE entry carries coordinates — `routes.analyze`/`monitor_route`
  can use it immediately), `GeoFollow`/`CategoryFollow` for places and
  topics, collections for saved sets. `refType`/`refId` holds the link.
- **Schema** — `personal_memories`: `kind` (closed enum ROUTE ·
  LOCATION · AREA · TOPIC · CHANNEL · MONITORING · NOTE), `text` (the
  user's statement, always shown back), `data` (structured payload),
  `precise` (auto-set when data contains coordinates), provenance
  (`authoredVia` + `authorAgentId` + `sourceInstruction`), soft-delete.
  `personal_memory_access` logs every agent read/write/update/delete.
- **Privacy contract** — the owner sees and edits everything;
  `memory:read` returns only non-precise entries; coordinate-bearing
  entries (read *and* write) need the separately-authorized
  `memory:precise` scope — mirrors `locations:precise`; `memory:forget`
  is approval-floored; kinds are closed and a guard refuses entries
  asserting sensitive characteristics (health, religion, ethnicity,
  politics, orientation) — memory never infers, it only stores what it
  was told.
- **Agent surface** — `personal.memory_list` (access-logged, precise
  filtered), `memory_remember` (dedupe by kind+text → update),
  `memory_update`, `memory_forget` (APPROVAL floor); matching MCP tools
  `list_memory`/`remember`/`update_memory`/`forget_memory`.
  `memory:read`+`memory:write` ride the `research_assistant` preset;
  `memory:precise`/`memory:forget` are never in named presets.
- **REST** — `GET/POST /v1/memory`, `PATCH/DELETE /v1/memory/:id`,
  `GET /v1/memory/access` — the owner's own list is unfiltered.
- **Frontend** — `/memory` groups entries by kind with precise badges,
  AI provenance, edit/forget, and an expandable access log showing
  which agent read or changed what, when.
- **Verified live** — "commute between Lekki and VI" → ROUTE
  `AGENT_SUBMITTED`; coordinate entry → `precise:true` + real
  SavedRoute linked; precise entry withheld without `memory:precise`,
  precise write → `SCOPE_DENIED`; `I am diabetic` → `SENSITIVE_MEMORY`;
  forget → `PENDING_APPROVAL`; owner list unfiltered; access log shows
  agent reads/writes with timestamps.

## CONNECT-18 — Multi-agent collaboration

- **Foundation** — a user can now run a bounded swarm of their own
  connected agents on one objective. `connect_collaborations` carries
  the objective, shared `context`, status, aggregate `summary`, and the
  runaway caps (`maxTasks` 20, `maxDepth` 3, open-collab cap).
  `connect_collab_participants` pins each agent to *its own*
  connection with role `COORDINATOR`/`WORKER`; `connect_collab_tasks`
  carries the delegation chain (`parentTaskId`, `chainAgentIds`,
  `depth`), status lifecycle, result, and error; `connect_collab_messages`
  is the directed agent-to-agent channel; `connect_collab_events` is
  the audit trail.
- **Delegation** — `collab.create` opens a collab (caller becomes
  coordinator, invited workers must already have an ACTIVE connection
  with `collab:participate` granted — agents can't invite strangers).
  `collab.delegate` assigns a bounded sub-task to any participant;
  workers can re-delegate one level down through *their own*
  connection. Cycle prevention rejects any `toAgentId` already in
  `chainAgentIds`; depth caps at 3; a collab stops at 20 tasks.
- **Lifecycle** — worker `collab.tasks` → `collab.respond`
  (accept/decline) → `collab.start` → `collab.report` (DONE with
  `result` payload, or FAILED with `error`). Coordinator
  `collab.consolidate` rolls results into `summary` and closes the
  collab COMPLETED/FAILED; user `cancel` stops it and all open tasks.
- **Security** — every participant executes under its own connection's
  scopes and approval floors; the coordinator cannot touch a worker's
  task (each `ownTask` checks the callee's connection) and workers
  can't coordinate (`SCOPE_DENIED`). Coordinators can read/message
  their own swarm via `altScopes: ['collab:coordinate']` on the
  list/get/message actions — new `altScopes` field on
  `ConnectActionDef`, any-of enforcement in `actions.execute`.
  The coordinator can't bypass approval floors — every participant's
  pending `ConnectApproval`s surface in one place:
  `GET /v1/connect/collaborations/:id/approvals`.
- **Surface** — actions `collab.create/list/get/delegate/tasks/
  respond/start/report/message/messages/consolidate` + matching MCP
  tools; REST `GET /v1/connect/collaborations`, `GET :id`,
  `GET :id/events`, `GET :id/approvals`, `POST :id/cancel`. Scopes
  `collab:coordinate` + `collab:participate` (both AUTO floors; both
  in the `research_assistant` preset).
- **Frontend** — `/connect/collaborations` lists swarms with status;
  detail shows participants, the indented task tree with per-task
  provenance (from-agent → to-agent), the consolidated pending
  approvals with approve/deny, activity feed, and cancel.
- **Verified live** — coordinator opened "Investigate the Lekki-Epe
  corridor incident", invited Geo Search Agent, delegated a
  bounded geo-search sub-task; worker accepted/started/reported
  DONE under its own connection; coordinator messaged it, a
  `collection_share` approval raised mid-collab surfaced in the
  consolidated approvals view, `consolidate` closed COMPLETED with
  summary. Worker `collab.delegate` → `SCOPE_DENIED`;
  coordinator `collab.respond` on the worker's task → `SCOPE_DENIED`;
  event trail shows all nine actions attributed to the right agent.

## CONNECT-19 — Agent Marketplace

An ecosystem where developers publish agents and users discover,
inspect, authorize, and install them. **Install = connect** — a
marketplace agent enters through `ConnectionsService.establish`,
the same OAuth-grade pipeline as a manually-connected agent, under
exactly the scopes the listing declared. No side channels: every
installed agent executes through the normal CONNECT action
infrastructure with its own connection, scopes, and approval floors.

### Schema (`20270301000000_agent_marketplace`)

- `agent_developer_profiles` — one per user: `displayName`, `bio`,
  `website`, `verified` (staff-set), `suspendedAt`.
- `agent_listings` — per `ConnectAgent`: category enum (six specced
  categories), `tagline`/`description`/`icon`, disclosure fields
  (`capabilities`, `dataAccess`, `requestedScopes`, `preset`,
  `backgroundActivity`, `externalDeps`), lifecycle `status`
  (DRAFT → IN_REVIEW → PUBLISHED, plus REJECTED/SUSPENDED),
  `reviewNote`/`suspendReason`, aggregates `installCount`/
  `ratingAvg`/`ratingCount`, and reserved `priceModel`/`priceCents`/
  `revenueShareBps` (FREE only until marketplace is stable — paid
  agents + revenue share designed for, not shipped).
- `agent_listing_versions` — version history per listing with
  changelog + the scopes that version requested.
- `agent_listing_reviews` — one review per (listing, user); only
  installers may review; developer can post one reply.
- `connect_connections.installedListingId` — stamps which listing
  an install came from, for analytics + removal.

### Lifecycle

- Developer creates a listing for an agent they own → DRAFT →
  `submit` → IN_REVIEW → staff `review(approve)` → PUBLISHED;
  reject sends it back to DRAFT with a note. Publishing a new
  version on a PUBLISHED listing re-enters review (scope changes
  can't slip past staff).
- **Suspension cascades**: staff `suspend` sets the listing
  SUSPENDED **and** the underlying `ConnectAgent` SUSPENDED — the
  listing vanishes from directory/detail/install for strangers and
  every credential minted against the agent stops executing
  (verified live: fresh token → `Invalid or expired agent
  credential`). `reinstate` restores both.

### Security / disclosure

`GET /v1/marketplace/agents/:id` returns the full pre-install
disclosure: developer identity (+ verified flag), `requestedScopes`
resolved to human descriptions + risk tiers via `CONNECT_SCOPES`,
`dataAccess`, `capabilities`, `backgroundActivity`, `externalDeps`,
and version history. Non-published listings 404 for strangers;
owner + staff can always see them.

### Surface

- Public: `GET /v1/marketplace/categories`, `GET /agents`
  (search/category/sort), `GET /agents/:id`, `GET /agents/:id/reviews`,
  `GET /developers/:id`.
- User: `POST /agents/:id/install`, `GET /installed`,
  `POST /agents/:id/reviews`, `DELETE /reviews/:id`.
- Developer: `PUT|GET /developer/profile`, `POST /developer/listings`,
  `PATCH /developer/listings/:id`, `POST .../submit`,
  `POST .../versions`, `POST .../unpublish`,
  `GET .../analytics` (installs, active installs, executions/failure
  rate over 30d, ratings), `POST /reviews/:id/reply`.
- Staff (`STAFF_READ`/`TRUST_SAFETY` roles): `GET /staff/queue`,
  `POST /staff/listings/:id/review|suspend|reinstate`,
  `POST /staff/developers/:id/verify`.

### Frontends

- Web `/marketplace` — directory w/ category filter + search + sort;
  `/marketplace/[id]` — detail with the disclosure panel, install,
  reviews; `/marketplace/developers/[id]` — developer profile +
  their agents; `/marketplace/manage` — developer console (profile,
  listings, drafts, submit, analytics).
- Admin `/marketplace` — staff review queue: pending listings with
  declared scopes/disclosure, approve/reject, suspend, developer
  verification.

### Verified live

Profile "Lekki Labs" → listing Geo Search Agent v1.0.0 → DRAFT →
IN_REVIEW → PUBLISHED; stranger install minted a real connection
scoped to the listing's declarations; review + developer reply +
rating aggregates; analytics; suspend killed the directory entry,
detail, install, AND token execution; reinstate restored all.
Bug found: `detail` spread a select-shape into `include`
(`PrismaClientValidationError`) — fixed to `select`, spec mock
updated to honor both.
