# OUR INTEL — MASTER CONTEXT

> Living project memory. **Read this file before every new prompt.**
> Update it at the end of every completed prompt.

## Product vision

Global, community-powered intelligence + social network: report, discover,
verify, discuss and track real-world events. **"The world, reported by the
people living in it."** Initial launch market: Nigeria (2027 elections
ambition); architecture is global-ready from day one. Design language:
"Global Intelligence Minimalism" — premium, dark-first, information-dense,
civilian (not military-surveillance aesthetic).

## Programme position

| Prompt | Scope                                  | Status        |
| ------ | -------------------------------------- | ------------- |
| 01     | Foundation & architecture              | ✅ complete    |
| 02     | Design system & brand                  | ✅ complete    |
| 03     | UX & screen architecture               | ✅ complete    |
| 04     | Backend + database schema              | ✅ complete    |
| 05     | Geography engine                       | ✅ complete    |
| 06     | Auth & profiles                        | ✅ complete    |
| 07     | Intel reporting & composer             | 🟡 code done — live verify pending Docker |
| 08     | Feed & interactions                    | ⬜             |
| 09     | Map & location intelligence            | ⬜             |
| 10     | Verification & evidence                | ⬜             |
| 11     | Search, trends, Intel Pulse            | ⬜             |
| 12     | Notifications & realtime               | ⬜             |
| 13     | Admin & trust/safety                   | ⬜             |
| 14     | Security & production readiness        | ⬜             |
| 15     | Final integration & release            | ⬜             |
| 16–19  | Clips, Live, AI, Pro/API (post-MVP)   | ⬜ later       |

## Locked decisions

- Monorepo, npm workspaces (ADR-0001). No orchestrator yet.
- Stack + pins: NestJS ^11, Next.js ^15.5, Prisma ~6.19, TS ~5.9, BullMQ ^5,
  Flutter 3.32.4, Python 3.12/FastAPI (ADR-0002).
- Prisma lives in `database/`; PostGIS via extensions; geometry through
  `Unsupported` + raw SQL (ADR-0003). Prisma 7/8 upgrade = planned work.
- Env/secrets model: root `.env` catalog + per-app overrides + boot
  validation (ADR-0004).

## API conventions (must not drift)

- `/api` prefix + URI version → `/api/v1/...`; OpenAPI at `/api/docs`.
- Success `{ data, meta{requestId} }`; error `{ error{code,message,details,requestId} }`.
- Cursor pagination for feeds; class-validator DTOs; pino structured logs.

## Database conventions

- UUID v4 PKs, UTC `timestamptz`, soft delete (`deletedAt`), revisions,
  transactional outbox. PostGIS `geography(…,4326)`; public vs restricted
  location always separated.

## Domain rules burned in early

- Report types ≠ categories. Verification status ≠ incident status.
- AI suggests; never auto-verifies. Volume ≠ confirmed severity.
- Likes/reactions ≠ evidence-based confirmation.

## Completed so far

- Repo audit, monorepo scaffold, docker infra (PostGIS/Redis/Mailpit).
- NestJS API: config, logging, envelope, error filter, health/readiness,
  OpenAPI, unit + e2e tests.
- Next.js web + admin shells wired to API health. Flutter shell wired to API
  health. FastAPI ai-engine. Two BullMQ worker scaffolds.
- Docs: architecture, 4 ADRs, dependency manifest, dev setup, security
  baseline, git conventions.
- **Design system (Prompt 02):** semantic tokens (`design-tokens` → CSS vars
  + generated Dart), `packages/ui` React library (30 components incl.
  signature `LocationHeader`), dark+light themes w/ `ThemeProvider`, motion
  tokens, typography scale, Flutter `design_system/` (theme + widgets +
  showcase), web showcase at `/design-system`, full docs in
  `docs/design-system/DESIGN-SYSTEM.md`.
- **UX architecture (Prompt 03):** mobile uses `go_router` +
  `StatefulShellRoute` — 5 primary destinations (Home/Map/Report-FAB/
  Clips/Profile) + all secondary + auth flow + 8-step report composer +
  intel detail/timeline. Web mirrors via `(app)`/`(auth)` route groups.
  `ScreenScaffold` enforces loading/empty/error/offline states.
  Docs: `docs/ux/` (inventory, navigation, journeys, interaction specs).
- **Backend + schema (Prompt 04):** 46-table Prisma schema (identity ×8,
  geography ×6 + area_follows, intel ×9, incidents ×4, social/messaging,
  trust & safety ×6, outbox, revisions) — migration
  `domain_foundation` + GiST spatial indexes. 19 modules wired into
  `app.module.ts` with global `AuthGuard` (session tokens hashed in
  `user_sessions`) + `RolesGuard`, `@Public()` opt-out. Cursor pagination
  helper (`common/pagination/cursor.ts`), `idOrPublicRef` lookup helper.
  Intel create is raw SQL (Prisma can't `create` models with required
  `Unsupported` geography). Seed: 12 categories + subs, NG/US/GB, Lagos
  area+locality, dev/moderator/admin users (`POST /auth/dev-session`).
  shared-types enums synced to all 16 DB enums.
- **Geography engine (Prompt 05):** GeoNames import pipeline
  (`database/geography/import-geonames.ts`, CC-BY 4.0, attribution recorded in
  `database/geography/README.md`) — 252 countries, 51,595 admin areas,
  95,482 localities (cities15000 + full NG deep dump incl. landmarks),
  345,897 aliases. Flexible self-referencing admin tree keyed on full
  GeoNames codes; `geoname_id`/`iso_code`/`population`/`timezone` columns +
  `pg_trgm` indexes added in `geography_engine` migration. API:
  `/geography/search`, `/resolve`, `children`, `path`,
  `representative-point` (privacy-preserving centroid). Resolver degrades
  over-long needles and returns multiple candidates on ambiguity.
  Seed skips geography once GeoNames rows exist. Env knobs documented in
  the geography README (`GEO_DEEP`, `GEO_CITIES`, …).
- **Identity/social/diplomatic (Prompt 06):** full auth lifecycle (register/
  login/refresh-rotation w/ reuse revocation, email+phone verification via
  Mailpit, recovery, session/device mgmt), profiles w/ privacy flags + public
  whitelist select, follow/block/mute, reputation_events ledger (no public
  score). `country_access_policies` + DiplomaticService gate intel reads —
  feed filter + 403 on detail, verified live.
- **Intel composer + media (Prompt 07):** draft/autosave/publish gate,
  6-state lifecycle w/ revisions, categories admin, MinIO presigned-PUT
  media pipeline w/ magic-byte sniffing + sharp variants. Web + mobile
  composers wired. Live E2E pending Docker recovery.
- **Feed + interactions (Prompt 08):** `reposts` model + migration
  `social_interactions_p08`. InteractionsModule — threaded comments,
  reactions (report+comment), reposts, bookmarks, content reports,
  `viewerState`. FeedService rewrite — for-you raw-SQL ranked keyset
  `(score,id)` cursor (freshness/importance/verification/followed/local/
  credibility weights), following merges authored+reposted, blocked/muted/
  blocked-by authors excluded, diplomatic `restrictedCountryIds` applied,
  Redis 30s first-page cache, `sort=new` chronological fallback. Web feed +
  intel detail (real comments/optimistic actions/share/report) + mobile
  home (4 segments, pull-to-refresh, scroll load-more, optimistic actions)
  + intel detail all wired to real API.
- **Map & geo-intelligence (Prompt 09):** `geo_follows` polymorphic
  subscriptions (COUNTRY/ADMIN_AREA/LOCALITY/LANDMARK, `NULLS NOT DISTINCT`
  unique index — Prisma compound-unique can't express it, service uses
  findFirst+create w/ P2002 fallback) + migrations
  `geo_intelligence_p09` / `geo_follows_nulls_not_distinct`.
  `GET /map/markers` — raw-SQL PostGIS: `ST_SnapToGrid` cell clusters below
  zoom 10 (count+centroid+dominant category+verified/developing splits),
  raw markers ≥10 (entity ids on payload power geo-follow), `ST_Intersects`
  bbox filter skipped for ≥180°-wide bboxes (antipodal-edge guard).
  `/map/density` volume-only cells; `/map/hotspots` keeps report_count vs
  confirmed/verified/developing as separate numbers — volume is never
  labelled severity. Filters: category/since/verification/incidentStatus +
  diplomatic exclusion on every endpoint. Social routes
  `POST|DELETE /social/geo/:type/:id/follow`, `GET /social/geo/following`.
  Web `/map` — MapLibre GL + OSM raster tiles, cluster circles, 4 filter
  axes, popup preview w/ delegated follow; mobile `map.dart` — flutter_map
  + OSM. Provider/licensing rationale in `docs/MAP-PROVIDERS.md`.
- **Verification & evidence engine (Prompt 10):** `ConfirmationType` on
  `intel_confirmations` (5 kinds, signed weights +3…−1 — upsert re-types
  the single row, never inflates count; self-confirm 403; 30/hr Redis
  limit). `intel_evidence` provenance columns (sha256/storageKey/byteSize/
  mimeType) + `duplicateOf` hash detection; `evidence_reviews` append-only
  disposition history. `verification_reviews.kind|priority` escalation
  (PRIVACY_VIOLATION 20 / VIOLENCE 18 / DISPUTED_SIGNAL 15 / APPEAL 12 /
  SENSITIVE_CATEGORY 10 / AI_FLAG 8 / MANUAL 5) — auto-created on
  sensitive-category publish, conflicting accounts, privacy/violence
  content reports, DISPUTED decisions. `GET /verification/reports/:id/explain`
  — plain-language why-status (public); `POST .../appeal` (3/day, deduped);
  `GET/PATCH /verification/reviews` staff queue. `AI_ADVISOR` interface +
  `HeuristicAiAdvisor` — duplicates (hash + pg_trgm), classification,
  evidence comparison, suspicious flags, location consistency — exposed
  read-only at `GET /ai/analysis/:reportId` (staff); `sensitive` flag on
  elections/security/emergency — AI never mutates either status dimension.
  `common/rate-limit.ts` Redis fixed-window limiter (fail-open).
- **Search, trends & Intel Pulse (Prompt 11):** `GET /search` — NL parse
  strips trailing "in/around/near/at <place>" (resolved locality→area→country
  precedence, exact then startsWith fuzzy) + temporal phrases
  (today/yesterday/this week/last 24h) into `publishedAt` ranges; explicit
  filters override NL-derived geo. Axes: keywords (title/description/
  publicRef contains), people (handle/displayName), places, country/area/
  locality, category+subcategory, date range, verification, incidentStatus —
  all with diplomatic exclusion; response echoes `parsed` interpretation.
  `GET /pulse` — hierarchical area summary (global→country→adminArea→
  locality) w/ verification-status totals, last-24h incident counts,
  category distribution, recent status changes (from verification_decisions),
  and per-child report counts for drill-down (global scope lists only
  countries with reports). `GET /trends` — raw-SQL ranked topics:
  (fresh/weekly momentum) × ln(1+distinct_authors) × ln(1+reports) ×
  (1 + 0.2·confirmations + 0.4·accepted_evidence), 1°-cell geographic
  concentration, 7-day window, DISTINCT counts (join-safe), make_interval
  parameterized window. `GET /pulse/summary` — extractive-only summary:
  templated prose from real rows + generatedAt + dataFreshness(age) +
  source refs + verified-vs-unverified split + honest limitations
  (coverage fraction, evidence-light count, no-data). Web `/search`
  (NL field + filter chips + reports/people/places) and `/trends`
  (pulse stats, drill-down breadcrumb, ranked trends, lazy summary);
  mobile `secondary.dart` SearchResults + Trends rewired to live API.
- **Notifications & realtime (Prompt 12):** `realtime/` — socket.io server
  on custom path `/rt`, five authenticated namespaces (feed / intel /
  notifications / messaging / live); auth = `auth.token` → sha256 →
  user_sessions (mirrors AuthGuard). Permission-aware rooms: `feed:global`,
  `intel:{reportId}` (diplomatic-checked on subscribe), `conv:{id}`
  (membership-checked), `live:global`, `user:{id}` everywhere. Every event
  carries `id`/`type`/`at`/`payload`; feed skips reports from
  policy-restricted countries (they reach followers via geo notifications).
  `notifications/` — `dispatch.service.ts`: notify() creates notification +
  delivery rows (SOCKET always, PUSH when devices exist), dedupeKey via
  unique index P2002 → null, frequency (MUTED records nothing, DIGEST defers
  to hour boundary), quiet-hours deferral via `deliver_after`, `ack()`.
  `outbox-relay.service.ts` (cron @ 5s + deliverDue flush): poll
  outbox_events (attempts/lastError/dead-letter at MAX_ATTEMPTS), fan-out —
  report.published → geo followers (all 4 levels, categoryKeys + diplomatic
  filter, INSTANT/DIGEST frequency) + categoryFollow topic followers +
  author followers (deduped by `seen` set); comment → COMMENT (top-level) vs
  REPLY (parent author only); reaction/repost/follow/verification→kind
  notifications; incident resolved → cascades to followers at every level
  inside scope (country → areas/localities/landmarks within; adminArea →
  sub-followers + parent-country followers) honoring categoryKeys +
  frequency; content_reported → SYSTEM to all staff. `prefs.ts` — quiet
  hours windows, validatePrefs. `push.provider.ts` — dev log provider.
  Endpoints: list(cursor)/:id/read/read-all (404 non-owner), devices
  register, prefs get/patch, deliveries/ack (REST ack), queue/stats
  (staff: outbox pending + delivery status counts + per-ns socket counts).
  Web `lib/realtime.ts` (socket.io-client, /rt path, reconnect, event-id
  dedupe) — home feed "new reports" pill on `intel.report.published`,
  `/notifications` real list + live push + mark-read. Mobile
  NotificationsScreen API-backed + dev device registration.
- **Admin & trust/safety (Prompt 13):** `UserRole` expanded to 9 roles —
  USER, ANALYST, SUPPORT_AGENT, VERIFICATION_REVIEWER, MODERATOR, GEO_ADMIN,
  TRUST_SAFETY_LEAD, PLATFORM_ADMIN (renamed from ADMIN), SUPER_ADMIN;
  `staff-roles.ts` exports backend-enforced sets (STAFF_READ / MODERATION /
  VERIFICATION / TRUST_SAFETY / GEOGRAPHY / PLATFORM) + `ROLE_RANK`;
  RolesGuard grants SUPER_ADMIN everything; role grants are hierarchical
  (can't grant at/above own rank, can't modify peers+). Moderation actions
  apply real effects in-tx: CONTENT_REMOVAL→REMOVED lifecycle,
  VISIBILITY_RESTRICTION→RESTRICTED, ACCOUNT_SUSPENSION/BAN→SUSPENDED,
  ACCOUNT_RESTRICTION→user_restrictions row, REINSTATEMENT→lift+reactivate,
  ESCALATION→TRIAGED+priority. `common/restrictions.ts` assertNotRestricted
  enforced at intel create/publish, comment, react, message send. Appeals:
  user files via POST /moderation/appeals; staff decide via
  /admin/appeals/:id/decide — approve lifts restrictions + reactivates.
  Sensitive handling: intel_reports.sensitive_tags (ELECTIONS/CRIME_VICTIM/
  PII/RESTRICTED_EVIDENCE) + GET /admin/intel/:id/reveal/:resource requires
  ≥10-char justification → privileged_access_logs + audit. Admin surface:
  overview, users (search/role/status/detail), intel (filters + visibility +
  sensitivity + reveals), appeals, media, geo (list + createLocality),
  analytics (daily series), broadcast (PLATFORM, deduped SYSTEM notif),
  security-logs (action-prefix slice), privileged-access, audit-logs,
  config (platform_config kv, audited PATCH). Admin app: Next.js console at
  apps/admin — dev-session sign-in, role-filtered sidebar, 15 routes:
  overview/users/intel/verification/moderation/appeals/incidents/media/
  geo/categories/analytics/notifications/security/access/config.

## Outstanding / known issues

- Docker Desktop occasionally wedges (backend `ioreg` timeouts, dead socket);
  recover via `kill <com.docker.backend pid>` then `open -a Docker` — a plain
  `open -a Docker` while the wedged backend lives does NOT respawn it.
- **MinIO image:** official `minio/minio` was pulled from Docker Hub and
  quay.io now requires auth — the compose `storage` service uses
  `bitnamilegacy/minio:2025.4.22` (Bitnami layout: data at
  `/bitnami/minio/data`, `MINIO_DEFAULT_BUCKETS` auto-creates the bucket).
- docker compose must run from repo root as
  `docker compose -f infrastructure/docker/docker-compose.yml --env-file .env`
  (root `.env` supplies POSTGRES_PORT=5433/REDIS_PORT=6380; running from the
  compose dir silently falls back to 5432/6379).
- **Host port note:** local Postgres/Redis already occupied 5432/6379 — docker
  publishes on **5433/6380**; `DATABASE_URL`/`REDIS_URL` reflect this.
- `prisma migrate dev` hangs on an interactive prompt in this environment —
  use `npm run migrate:deploy` + `npm run generate` in `database/`.
- `psql` is not on host PATH — use `docker exec our-intel-db psql -U our_intel -d our_intel`.
- Workers have no job handlers yet; web/admin/mobile are connectivity shells.
- WebSockets, throttling intentionally absent until their prompts.
- `next lint` deprecation warnings (cosmetic; ESLint still runs clean).
- Jest "did not exit" warning after suites pass (open handle — non-blocking;
  investigate when suite grows).

## Prompt 04 verification evidence

- `prisma migrate deploy`: `domain_foundation` applied — 46 tables verified
  in Postgres incl. GiST indexes on all geography columns.
- Unit tests 12/12 (cursor pagination, VerificationService in isolation with
  mocked Prisma, health contract). e2e 3/3.
- `npm run lint` + `npm run typecheck`: all workspaces clean.
- Live verified: `POST /auth/dev-session` → session token → `GET /users/me`;
  `POST /intel` wrote real PostGIS point (public + restricted columns
  separately, confirmed via `ST_AsText`); `GET /feed/global`,
  `GET /map/markers` (bbox `ST_Intersects`), `POST .../confirm`,
  `POST .../decision` (UNVERIFIED→CORROBORATED, outbox row written
  atomically), `POST /evidence/...`, `GET /categories` (12 seeded).
- Auth enforcement live: 401 without token, 403 on moderator route as USER.

## Prompt 05 verification evidence

- `npm run import:geo` idempotent: 252 countries / 51,595 admin areas /
  95,482 localities / 10,870 landmarks / 345,897 aliases in Postgres;
  re-runs update in place (deep-import alias delete scoped to the file's
  own geoname ids).
- Live: `/geography/search?q=lekki` → Nigeria·Lagos·Eti Osa·Lekki first;
  `/geography/resolve?text=Lekki Phase One, Lagos` → same hierarchy as top
  candidate (`ambiguous: true`); `resolve?text=Paris` → multi-country
  candidates, ambiguous.
- Unit tests 19/19 incl. `resolve.logic.spec.ts` (normalize + scoring +
  disambiguation). Lint + typecheck clean.
- OpenAPI: 47 paths at `/api/docs` (`/api/docs-json`).

## Prompt 06 verification evidence

- Migration `identity_social_p06`: `verification_tokens`,
  `reputation_events`, `country_access_policies` + user/profile/session
  columns + 3 enums (VerificationTokenKind, ResidencyLevel,
  ReputationEventKind).
- Auth live via Mailpit: register → login → verify link extracted from the
  real email (token `oi_v_…`); refresh rotation + **reuse detection** revokes
  all sessions; phone codes (`devCode` in dev); recover/reset; session +
  device management; scrypt hashing; failed-attempt lockout.
- Social live: `/users/search` (private profiles excluded via two-query
  approach — JSON-path `NOT` on nullable relation was broken); follow devuser;
  followers/following cursor lists; counts maintained on `user_profiles`.
- Reputation: `ORIGINAL_REPORT` recorded on intel post; `/reputation/me` +
  `/me/recent` return category tallies only — no public score (per spec).
- Diplomatic module live: admin set NG `requiredResidency=RESIDENT` →
  UNDECLARED viewer gets 403 on `OI-2026-0001` and NG report filtered from
  feed; nationals exempt. Admin CRUD on `country_access_policies` +
  `/diplomatic/check/:iso2`.
- Web: real login/register/verify/recover + `/profile` + followers/following
  + `/u/[handle]` (follow/block); token in localStorage w/ auto-refresh on
  401. `next build` clean, 25 routes.
- Mobile: `app/api.dart` (ApiClient + AuthState via shared_preferences);
  auth screens + profile/edit/followers/following/public-profile all wired.
  `flutter analyze` clean, `flutter test` 1/1.
- Tests 19/19; lint + typecheck clean across all workspaces.

## Prompt 07 implementation notes (pending live verify)

- Migration `intel_composer_p07` (written, apply on Docker recovery):
  `public_location`/`country_id` nullable for drafts, `address_text`,
  subcategory `position`, media `storage_key/mime_type/byte_size/sha256`.
- Composer: `POST /intel/drafts` + autosave `PATCH` (DRAFT-only path, no
  revisions), `POST /intel/:id/publish` — server gate enforces description
  ≥20 chars, country, active category, valid subcategory, and a meaningful
  area (adminArea/locality/coords; `public_location` derived from
  landmark → locality → area center when coords absent). Drafts hidden
  from non-authors in `findOne`.
- Lifecycle: `PATCH` published → UPDATED + revision; `POST /:id/correct` →
  CORRECTED + revision; `DELETE /:id` → RETRACTED (author) / REMOVED
  (staff + deletionReason + outbox). `GET /:id/revisions` public.
- Media: `POST /intel/:id/media/sign` validates kind/MIME/size (docs
  rejected) → presigned PUT → `POST .../complete` verifies stored size →
  BullMQ `media.process` → worker sniffs magic bytes (exe/ELF/Mach-O/
  shebang rejected → FAILED), sharp thumbnail + webp variant, originals
  preserved. MinIO added to docker-compose (S3-compatible, mirrors R2).
- Categories admin: full CRUD + deactivate + reorder via `position` on
  both levels; `GET /categories` stays public+active for the composer.
- Web composer: real geography cascade (252-country search → areas →
  localities → landmarks + address), live categories, debounced draft
  autosave w/ save-state indicator, media sign→PUT→complete per file,
  publish failures surfaced without losing the draft.
- Mobile composer: same flow (`FilePicker.pickFiles` + presigned PUT);
  `api.dart` `ApiResult.data` widened to `dynamic` — array endpoints were
  unreachable before.
- Unit tests 43/43 (10 media-policy + 14 intel-lifecycle incl. publish
  gate matrix, draft privacy, retract/remove split). Lint + typecheck +
  `next build` (25 routes) + `flutter analyze` all clean.
- **PENDING**: Docker Desktop daemon was unresponsive during this window —
  `migrate deploy`, MinIO boot, and the live publish/media E2E still need
  to run once it recovers. (RESOLVED — see Prompt 08 notes; all passed live.)

## Prompt 08 implementation notes (pending live verify)

- `reposts` table (migration `social_interactions_p08` — apply on Docker
  recovery, alongside the pending `intel_composer_p07`).
- Interactions endpoints under `/v1`: `intel/:id/comments` (GET public /
  POST auth), `comments/:id/replies`, PATCH+DELETE `comments/:id`
  (author/staff), PUT+DELETE `intel/:id/reactions/:kind` +
  `comments/:id/reactions/:kind`, POST+DELETE `intel/:id/repost` and
  `/bookmark`, `GET /v1/bookmarks`, `POST intel/:id/report` +
  `comments/:id/report`. `GET /intel/:id` returns `viewer` interaction
  state when authenticated.
- Feed: `GET /v1/feed/{for-you,following,local,global}` — `sort=new`
  forces chronological; for-you default is ranked keyset SQL.
  `countryId`/`adminAreaId`/`categoryId` filters on all segments.
- Web feed page: 3 segments + Ranked/Latest toggle, cursor load-more,
  refresh, optimistic react/confirm/repost/bookmark with snapshot
  rollback. Intel detail: full report, media render, confirm/upvote/
  repost/save/share/report + threaded comments with reply + load-more.
- Mobile: home 4-segment TabBar w/ Ranked/Latest toggle, RefreshIndicator,
  scroll-edge pagination, optimistic action row; intel detail wired the
  same (confirm/evidence sheet/comments/share/report).
- Unit tests 56/56 — +7 feed spec (exclusion, diplomatic, following OR
  incl. reposts, ranked keyset order+cursor, sort=new bypass, anon display,
  viewer stats) +6 interactions spec (repost gating/idempotency, unknown
  kind, foreign parent, author/staff delete, 404s).
- Lint + typecheck + `next build` + `flutter analyze`/`flutter test` clean.
- **VERIFIED LIVE** (Docker recovered): `migrate deploy` applied both
  `intel_composer_p07` + `social_interactions_p08`. Bugs found & fixed during
  E2E: (1) `media.service` imported `MEDIA_QUEUE_TOKEN` from `media.module` —
  circular import → Nest DI index[3] undefined; token moved to
  `media.constants.ts`. (2) `PATCH /intel/:id` bound `UpdateIntelDto` —
  whitelist stripped geography/category from draft autosave; now binds
  `DraftIntelDto`, published path applies title/description/address only
  (20-char floor kept). (3) Ranked keyset cursor used `now()` — freshness
  score drifted between pages, boundary row repeated on p2; cursor now pins
  `evalTs` (score|id|evalTs) — verified non-overlapping pages live.
  Live E2E evidence: draft→autosave(geo+cat)→publish gate fails→fix→
  PUBLISHED (public_location derived); media sign→real MinIO PUT 200→
  complete→worker READY + thumbnail; feed global (anon, NG filtered by
  diplomatic) + for-you ranked + following (repost of foreign report
  surfaces); comment+reply+UPVOTE+bookmark+repost+confirm all persisted;
  detail viewer state correct; bookmarks list; content report → OPEN.

## Prompt 09 verification evidence

- Live E2E (real Postgres+PostGIS): zoom-4 world bbox → 2 cluster cells
  (Lagos count 2 dominant `security`, NYC count 1); zoom-12 Lagos bbox →
  raw markers w/ entity ids; `/map/hotspots` → Lagos cell report_count 2 /
  confirmed 2 / verified 0 / developing 0, 1-report NYC cell excluded by
  `HAVING >= 2`; `/map/density` volume-only cells.
- Filters live-verified: category=traffic → cluster dominant key `traffic`;
  `since` excludes older reports; `verification=CORROBORATED` narrows to
  OI-2026-0001; `incidentStatus` works; invalid enum → 400 VALIDATION_ERROR.
- Diplomatic exclusion: anonymous viewer gets 0 markers over Lagos (NG
  restricted) but 1 over NYC — spatial privacy gate holds on map paths.
- Geo-follows live-verified: follow NG → row, re-follow idempotent (same
  row), list resolves target name/iso2, unfollow → empty list.
- Bugs found & fixed during live verify: (1) invented `ESCALATING`
  IncidentStatus literal → 22P02, corrected to enum's `DEVELOPING`/`ACTIVE`;
  (2) correlated dominant-category subquery referenced ungrouped outer
  column → restructured to derived-table `g.cell` grouping; (3) PostGIS
  geography antipodal edge on ≥180° bbox → spatial filter skipped at
  near-worldwide span; (4) `count(*)` BigInt broke JSON serialization →
  `::int` casts; (5) dominant-category subquery ignored filters → aliased
  `filters(q, restricted, 'r2')`.
- Tests 60/60 (map spec 4), API tsc clean, `next build` 24 routes clean
  (`/map` 278 kB w/ MapLibre), eslint clean, `flutter analyze` clean,
  `flutter test` 1/1.

## Prompt 10 verification evidence

- Live E2E: larryt FIRSTHAND confirm on OI-2026-0003 → weight 3, tally
  {total 2, weighted 4}; devuser self-confirm → 403; larryt switches to
  CONFLICTING_ACCOUNT → weight −1 + DISPUTED_SIGNAL review (p15).
- Explain live: plain reasons list incl. "Conflicting accounts exist —
  treat with caution" + evidence/decision provenance. Appeal → PENDING
  review p12; duplicate appeal → 400; appeal resolve → ESCALATED.
- Reviewer permissions live: devuser (USER) → 403 on `/verification/reviews`
  AND `/evidence/:id/review`; moderator queue priority-ordered, resolve
  records reviewerId. Evidence submit w/ sha256 → second identical hash
  flagged `duplicateOf`; ACCEPTED disposition + append-only history row.
- `GET /ai/analysis/OI-2026-0003`: sensitive:true (security), classification
  suggested `traffic` w/ matched terms, evidence hash-dup surfaced,
  FRESH_ACCOUNT_BURST flag, location-consistency consistent.
- `decide → DISPUTED` → escalation review in same tx (deduped vs existing
  pending DISPUTED_SIGNAL — one row, not two).
- Bug found live: `@IsUrl()` rejects localhost (require_tld default) —
  dev MinIO evidence URLs 400'd; fixed with `require_tld:false`.
- Tests 69/69 (verification spec ×12: dup-by-type, conflicting escalation,
  self-confirm 403, rate-limit 429, no-op transition, DISPUTED tx
  escalation, explain copy, appeal dedupe, sensitive-only escalation,
  double-resolve rejection). API tsc, eslint, `next build`, flutter
  analyze + test all clean.

## Prompt 11 verification evidence

- Search live: "Flooding in Lagos today" → parsed {keywords:"Flooding",
  locality:Lagos (resolved), temporal:today w/ UTC range}; "road in Lagos"
  → OI-2026-0003 (keyword+geo intersection); "larry" → user larryt;
  verification=DISPUTED → only OI-2026-0003; empty `q=` → 400 (Length≥1).
  Anonymous `in Nigeria` → 0 reports + resolved NG (diplomatic block).
- Pulse live: global totals {3 reports, 1 unverified, 1 corroborated,
  1 disputed}, categories Security/Traffic/General ×1, recentChanges from
  verification_decisions (DISPUTED + CORROBORATED entries). Children:
  global → [NG×2, US×1] only; NG → 37 states sorted Lagos-first(×1);
  Lagos state → localities incl. Lagos CITY×1. Anon: NG scope → 404,
  NG absent from global children.
- Trends live: ranked [Security/Lagos 0.77 (1 rep,1 author,1 conf,1 ev),
  Traffic 0.58, General/US] — DISTINCT-author dampening + evidence bonus
  ordering verified; windowHours parameterized via make_interval.
- Summary live (NG): extractive prose, generatedAt + 55-min freshness,
  2 sources w/ report ids, verified-vs-unverified split, honest
  limitations (empty when coverage complete).
- Bugs found live: make_interval(hours=>bigint) doesn't exist → ::int
  cast; global drill-down listed all 240 countries → now report-bearing
  only. Spec caught: restricted early-return dropped resolvedPlace.
- Tests 82/82 (search spec: NL parse/place precedence/temporal/explicit-
  override/diplomatic; pulse spec: totals+drill, restricted scope,
  DISTINCT/parameterization assertions, extractive limitations). API tsc,
  eslint, next build, flutter analyze + test all clean.

## Prompt 12 verification evidence

- Fan-out live: larryt comment/react/repost/follow on devuser's report →
  COMMENT/REACTION/REPOST (+FOLLOW from fresh admin→larryt edge) created via
  outbox relay; repeat follow on existing edge → no event (dedupe).
- Geo alert live: devuser geo-follow LOCALITY:Lagos (all cats, INSTANT) →
  LOCATION_ALERT "New report in Lagos, Nigeria" on larryt's Lagos publish;
  larryt (author + security-only DIGEST follow) correctly excluded.
  devuser's simultaneous topic-follow on same category → single
  notification (LOCATION_ALERT won; seen-set dedupe).
- Frequency/quiet hours live: larryt quiet 00:00–23:59 → FOLLOW deliveries
  QUEUED with deliver_after set (SOCKET+PUSH rows); pre-quiet REPORT_UPDATEs
  show SENT — deferral applies prospectively.
- Sockets live (node socket.io-client, /rt path): all 5 namespaces connect;
  `hello` carries {namespace,userId}; bad token → "Invalid session";
  `intel subscribe` permission-check → {ok:true}; US publish →
  feed `intel.report.published` (Lagos publishes correctly skip feed:global
  — diplomatic); comment → `/notifications` push + `intel.comment.added`
  room event + socket `ack` → delivery DELIVERED + acked_at; moderator
  incident RESOLVED → `incident.resolved` on `/live` + INCIDENT_RESOLVED
  notification to devuser (cascade: Lagos-locality follower of NG-country
  incident; larryt security-only filtered out).
- REST: device register 201; prefs PATCH persists quiet hours; geo-follow
  PATCH stores categoryKeys+frequency; topic follow/unfollow; mark-read →
  read:true; non-owner mark-read → 404; deliveries/ack REST path → true;
  queue/stats (staff): {outboxPending:0, deliveries SENT/QUEUED/DELIVERED,
  sockets per-ns} — non-staff 403.
- Bug found live: incident resolution only matched same-level geo follows —
  now cascades into the scope (country→areas/localities/landmarks,
  adminArea→sub-followers+parent country) w/ categoryKeys filter.
- Tests 96/96 (notifications spec: quiet hours incl. Dec-31 rollover,
  MUTED/DIGEST, dedupe, ack ownership, reply-vs-comment routing). API tsc +
  eslint, web eslint, flutter analyze clean.

## Prompt 13 verification evidence

- Role matrix live (10 seeded staff handles): overview 200 for PLATFORM_
  ADMIN/ANALYST/SUPPORT_AGENT, 403 for USER; verification reviews 200 for
  VERIFICATION_REVIEWER, 403 for ANALYST; privileged reveal 403 for
  MODERATOR, 400 without justification, 200 with — and lands in
  privileged_access_logs with actor+role+justification.
- Restriction cycle live: POST_INTEL/COMMENT restriction → larryt comment
  403; appeal filed → support lists it (200); moderator approves →
  restrictions lifted + comment 201.
- Action effects live: CONTENT_REMOVAL → OI-2026-0004 lifecycle REMOVED;
  VISIBILITY_RESTRICTION → OI-2026-0003 RESTRICTED (restored after test).
- Hierarchy live: moderator role-grant 403; admin granting SUPER_ADMIN 403;
  SUPER_ADMIN grants ANALYST 200 (audited as security.user_role_changed).
- Broadcast → 10 recipients deduped; moderator 403. Config PATCH 400'd on
  whitelist-stripped `value` (fixed via @Allow) → round-trip verified;
  moderator 403. Geo admin creates locality (Abeokuta), moderator 403.
- Sensitivity tags: PII+ELECTIONS set on report → filter sensitive=PII hits.
- security-logs slice shows role-change + restriction + privileged entries;
  audit-logs, analytics series, media, geo lists all live.
- Tests 107/107 (admin spec: role hierarchy incl. SUPER_ADMIN bypass,
  reveal justification+double-audit, restriction lift, appeal→reinstate,
  broadcast dedupe). API tsc + eslint, admin tsc + eslint + next build
  (15 routes) clean. Seed roster now spans all 9 roles.

## Prompt 03 verification evidence

- `flutter analyze` clean; `flutter test` 1/1 (nav shell: five destinations).
- `next build`: 22 routes — all app + auth + intel/[id] + report wizard ship.
- `npm run lint` + `npm run typecheck`: all workspaces clean.

## Prompt 02 verification evidence

- `@our-intel/ui` lint + typecheck clean; consumed by web + admin
  (`transpilePackages` in both `next.config.ts`).
- `npm run generate:dart` → `apps/mobile/lib/design_system/tokens.dart`.
- `next build`: web (incl. `/design-system` route) + admin clean.
- `flutter analyze`: no issues; `flutter test` 1/1 pass.
- `npm run lint` + `npm run typecheck`: all 10 workspaces clean.

## Prompt 01 verification evidence

- `npm install`: 937 packages, clean.
- `prisma migrate dev`: `init` applied — postgis extension + `countries` table.
- API unit tests 4/4, e2e 3/3. ai-engine pytest 3/3. flutter test 1/1.
- `npm run lint` + `npm run typecheck`: all workspaces clean.
- `next build` passes for web and admin.
- Live: `GET /api/v1/health` → `ok` (database up, redis up); web + admin +
  media-worker `/health` verified against real dependencies.

## Prompt 14 verification evidence

- **C-1 (fixed, HIGH): anonymous `authorId` leak** — `present()` nulled
  `author` but left `authorId`, deanonymizing anonymous reports in feed,
  intel detail AND search. Now both fields null for every viewer except
  the author (staff reveal = audited admin endpoint). Live: OI-2026-0010 —
  larryt + anonymous viewers get author/authorId null; devuser (author)
  sees self. Spec regression tests in intel.service.spec.
- **Global rate limiter added** — public reads (feed/search/map) had no
  cap. `GlobalRateLimitGuard` 120/min anon per-IP, 600/min authed per-user,
  env-tunable, health-exempt, fail-open. Live: req 121–130 → 429.
- **Privacy endpoints added** — `GET /users/me/export` (14-section export,
  no password/token hashes — live: devuser export returns user/reports/
  sessions/…) and `DELETE /users/me` (tombstone: freed email/handle, phone
  nulled, status DELETED, all sessions revoked, devices dropped — live:
  post-delete token 401s).
- **Realtime target fixed** — publish→socket p95 was 2786ms (>2s target,
  poll-bound at TICK_MS=3000) → TICK_MS=1000 → re-measured p95 998ms.
  Scale path documented: pg LISTEN/NOTIFY.
- **Perf measured** — every read p95 ≤36.5ms (target 300), every write
  p95 ≤43.9ms (target 500); 20 parallel comments p95 94ms; 30 parallel
  feed reads p95 202ms. Dev-dataset baseline (~10 reports, localhost).
- **Backup+restore actually exercised** — scripts/backup-db.sh (22MB dump
  + sha256 manifest) → scripts/restore-db.sh restored 60 tables/9 reports/
  10 users into scratch DB. `--promote` swaps into live.
- **Docs**: docs/SECURITY-AUDIT.md (per-category verdicts + remediation
  R1–R7), docs/PRIVACY-COMPLIANCE.md (NDPA/GDPR/other markets + deletion
  semantics), docs/PERFORMANCE.md (measured vs targets), docs/DEPLOYMENT.md
  (health/monitoring/backups/restore/rollback/scaling seams),
  docs/PRODUCTION-READINESS.md — verdict NOT production-ready: blockers
  B1–B10 (single-node realtime, no TLS/LB, dev secrets, dev-dataset perf,
  media backups, legal review, availability unmeasured).
- Swagger defaults off in production. Tests 112/112, tsc + eslint clean.

## PROMPT 16 — Intel Clips (clip-form vertical video)

- **Model**: a Clip IS an `IntelReport` with `reportType=CLIP` — reuses
  lifecycle, visibility, geo hierarchy, categories, moderation, social
  actions, notifications, verification. `linkedReportId` points at the
  report the clip documents (validated published, nullable).
- **Schema**: `IntelReportType.CLIP`; `ContentReportReason` gained
  `COPYRIGHT` + `DANGEROUS_CONTENT`; `intel_media` gained `caption_url`
  (WebVTT) + `renditions` (jsonb); new `intel_views` table — unique
  (report_id, viewer_id, viewed_day) for once-per-day-per-viewer dedupe
  with accumulated watch_ms.
- **API** (`clips` module): `POST /v1/clips` publish (delegates to
  intel.create → outbox event, reputation, sensitive-category escalation
  included); `GET /v1/clips` discovery feed scored on followed creators
  (+4)/geo follows (+2-3)/category follows (+2)/home geo (+1-1.5)/
  freshness decay (2·e^-h/48)/evidence quality (≤+2)/verification
  (+1-2, DISPUTED/FALSE -4) — engagement is only a 0.1·log tie-breaker so
  unverified viral can never outrank verified local intel;
  `GET /v1/clips/:id` (public, diplomatic-checked, visibility-enforced);
  `POST /v1/clips/:id/view` (dedupe + watchMs accumulate);
  `PUT /v1/clips/:id/captions` (author-only WebVTT).
- **Publish flow**: existing media sign→PUT→complete. `complete` accepts
  `trimStartSec`/`trimEndSec` → passed through the BullMQ job payload →
  worker applies -ss/-to to renditions + poster seek, original preserved.
- **Worker video path**: ffprobe → poster JPEG (seek trim.start+0.5) →
  360p/720p mp4 renditions (H.264/AAC, faststart) → renditions jsonb.
  60s cap enforced on the *trimmed* duration for CLIP reports. Gated on
  `ffmpegAvailable()` — without ffmpeg the video falls through to the
  generic READY path (no renditions), so dev machines without ffmpeg
  still work.
- **Web**: `/clips` vertical snap-scroll (IntersectionObserver autoplay
  >0.6, mute toggle, captions track, verification badge, action rail);
  `/clips/new` publish (pick→trim→description→geo/category→optional
  linked report→sign/PUT/complete); `/clips/[id]` deep-link; shared
  `components/clip-slide.tsx`.
- **Mobile**: `ClipsScreen` — PageView vertical, per-index
  VideoPlayerController lifecycle (init on show, prefetch ±1, dispose
  <-1), tap pause/resume, long-press mute, view+watchMs tracking,
  comments bottom sheet, action rail (confirm/comment/repost/bookmark/
  mute/report incl. COPYRIGHT + DANGEROUS_CONTENT), linked-report chip.
- **Live E2E**: published OI-2026-0050 (+ anon OI-2026-0052 linked to
  OI-2026-0001) → sign→PUT→complete(trim 2-45s)→PROCESSING→READY;
  view dedupe (counted:true then false); anon clip hides author+authorId
  from others, shows self to author; comment/repost/bookmark/UPVOTE all
  reuse intel endpoints; DANGEROUS_CONTENT flag lands in content_reports;
  anon (unauthenticated) feed returns [] under diplomatic NG fence — same
  rule as intel feed.
- ffmpeg install via Homebrew in progress (Intel Mac — source build of
  deps incl. python@3.15). Transcode path is code-complete and gated on
  binary presence; live-verified upload/queue/READY path, full renditions
  E2E pending the binary landing.

## Intel Clips rename + PROMPT 17 — Intel Live

- **Clips rename**: Intel Shorts → Intel Clips everywhere — module
  `clips`, routes `/v1/clips` + `/clips`, `ClipSlide`, mobile
  `ClipsScreen`, enum `IntelReportType.SHORT→CLIP` via
  `ALTER TYPE RENAME VALUE` (existing rows migrated in place; live
  verified: /v1/clips serves all 3, /v1/shorts 404s).

- **Provider choice: LiveKit** (docs/LIVE-PROVIDER-EVALUATION.md) —
  open SFU, sub-second two-way latency (Agora priced per-viewer-minute,
  Cloudflare Stream one-way HLS 3-10s), egress→S3/MinIO replay,
  first-party Flutter SDK, self-host exit path. Access tokens are
  hand-rolled HS256 JWTs with `video` grants — zero new deps.
- **live_broadcasts**: publicRef LV-YYYY-NNNN, host, title, geo at
  broadcaster-chosen `precision` (HIDDEN→null, AREA→0.5°, LOCALITY→
  0.01°, EXACT→raw — exact GPS never mandatory), access tiers
  (PUBLIC/AUTHENTICATED/VERIFIED_ONLY), anonymousDisplay, provider
  roomName, egressId, recordingEnabled/allowReplay/replayUrl,
  viewer/peak counts, terminatedById+reason.
- **Endpoints**: POST /v1/live start (restriction-checked, room create,
  optional egress, emits broadcast.live to live:global); GET /v1/live
  feed w/ status/category/country/search; GET /v1/live/map (HIDDEN
  excluded, coords degraded); GET /v1/live/:id + /host-token (host-only,
  canPublish grant) + /join (viewer grant canPublish:false, or REPLAY
  url); POST /:id/end (host), /:id/messages (CHAT/QUESTION, persisted +
  socketed), /:id/report (→ moderation case, TargetType.BROADCAST);
  PATCH /:id/recording (host); POST /:id/terminate + /:id/eject +
  messages/:id/hide (MODERATION, audit-logged); GET admin/list
  (STAFF_READ); POST /v1/webhooks/livekit (Bearer-gated) →
  participant_joined/left→viewerCount, room_finished→ENDED,
  egress_ended→replayUrl.
- **Realtime**: /live namespace `subscribe {broadcastId}` →
  live:{id} room, access-checked; socket membership drives viewerCount
  when no provider webhook; broadcast.chat/question/viewers/ended/
  terminated events. Spec-verified.
- **Web**: /live discovery (tabs live/replays + map mode + filters +
  realtime list updates), /live/new go-live wizard (title→category→
  country→area→locality→precision picker→access→privacy toggles→
  linked report; representative-point for shared coords, device GPS
  only on EXACT), /live/[id] room (livekit-client dynamic import when
  configured, replay <video>, socket chat + viewer counts, host
  end/record controls, report).
- **Mobile**: LiveDiscoveryScreen real feed; LiveRoomScreen — metadata,
  replay via video_player, chat. livekit_client SDK deferred (real
  transport needs it + platform permissions; provider seam ready).
- **Live E2E**: LV-2026-0001 LOCALITY snapped 6.4474→6.45; viewer JWT
  canPublish:false vs host true; HIDDEN→lat null; AUTHENTICATED anon
  join→403; DANGEROUS_CONTENT report→moderation case; recording toggle
  fails clean 400 when provider unreachable (bug found+fixed: unguarded
  twirp call 500'd); end→ENDED; join ended+replayUrl→REPLAY url;
  terminate→TERMINATED+audit moderation.broadcast_terminated; webhook
  401 bad token, participant_joined→count 12, egress_ended→replay_url.
- Tests 143/143, API tsc + eslint, web next build, flutter analyze
  all clean. ffmpeg brew build still compiling (renditions path gated).

## PROMPT 18 — Our Intel AI

- **Provider abstraction** (`llm.provider.ts`): `LlmProvider` interface +
  `LLM_PROVIDER` token. `ExtractiveLlmProvider` (default, deterministic,
  in-process — answers assembled only from retrieved rows) and
  `HttpLlmProvider` (OpenAI-compatible chat-completions; activated only
  by AI_EXTERNAL_ENABLED + AI_LLM_BASE_URL/KEY/MODEL). External output is
  post-validated — any cited ref not in the retrieved set discards the
  response and falls back to extractive. Any provider failure falls back
  too. Zero vendor SDK in app logic.
- **Retrieval layer** (`retrieval.ts`): the ONLY path platform data
  reaches AI. Hardwired `visibility=PUBLIC` +
  `lifecycle∈PUBLISHED/UPDATED/CORRECTED` + diplomatic fence per viewer.
  Geo resolution: locality → admin area → country (exact → prefix).
  `LlmContext` is the privacy boundary — refs/titles/timestamps/status/
  geo names only; no user identity, contact data or coordinates beyond
  locality names ever cross.
- **Assistant** (`assistant.service.ts`): `POST /v1/ai/assistant` — NL
  intent parse (place, temporal today/yesterday/week/month/latest,
  category lexicon, verification filters, OI-/INC- refs, question kind)
  → access-filtered retrieval → cited answer. Responses carry
  citations[], scope, window, verified/unverified counts, confidence,
  limitations[], provider + echoed intent. Persisted in
  ai_conversations/ai_messages for authed users (GET conversations,
  GET conversations/:id); anonymous = stateless public-scope answers.
- **Capabilities**: heuristic advisor extended with subcategory
  suggestions (seeded-key lexicon); `GET /v1/ai/clusters` incident
  clustering (same country+area+category within 72h, suggestion-only);
  `POST /v1/ai/translate` (external-provider-gated, honest 503 when
  unconfigured); analysis endpoint now returns suggestedSubcategoryKeys;
  moderation assistance = analysis (duplicates/suspicious/evidence/
  location consistency). Search assistance = the assistant itself.
- **Async**: `POST /v1/ai/triage/:reportId` → outbox ai.triage.requested
  → relay handler runs analysis → ai_triage_results row + AI_TRIAGE
  notification (new NotificationKind). GET /v1/ai/triage/:reportId lists
  stored results.
- **Live E2E**: "What is happening in Lagos?" anon → diplomatic-fence
  limitation (no leak); authed → cited OI-2026-0003 [disputed].
  Disputed/verified filters restrict retrieval; Abuja/Lekki/Kano queries
  resolve geo + honest no-data; INC-2026-0001 updates resolve incident
  scope; translate→503; clusters→3 suggestion groups w/ verificationMix;
  triage→stored result w/ subcategories + AI_TRIAGE notification.
- **Web** `/ai` chat page (citation chips with verification colors,
  limitations, provider badge, suggestion prompts, anon notice) in shell
  secondary nav. **Mobile** `AiAssistantScreen` (chat bubbles, citation
  chips → intel detail, suggestions) on route `/ai`.
- Bug found live: publicRef passed into incident `id` UUID clause →
  500; fixed via idOrPublicRef.
- Tests 155/155, API tsc+eslint, web next build (/ai 2.17 kB), flutter
  analyze all clean. ffmpeg still compiling; LiveKit media path still
  needs a real deployment — both unchanged from P16/P17.

## PROMPT 19 — Our Intel Pro + Intelligence API (commit pending)

Commercial layer on top of the public network — institutional accounts,
professional dashboard, permissioned data API. Separate commercial product,
same anonymized retrieval core (`pro/data.service.ts`).

- **Schema**: `Organization` (publicRef ORG-YYYY-NNNN, slug, kind
  NEWSROOM/NGO/RESEARCH/BUSINESS/LOGISTICS/HUMANITARIAN/PUBLIC_INTEREST,
  verificationStatus, country FK), `OrgMember` (OWNER/ADMIN/ANALYST/VIEWER),
  `OrgMonitor` (saved named filters), `OrgSubscription` (OrgPlan FREE/PRO/
  ENTERPRISE, monthlyQuota, billingExternalId), `OrgApiKey` (sha256 hash,
  prefix, scopes text[], ratePerMin, dailyQuota, expiresAt/revokedAt),
  `ApiUsageLog` (endpoint, statusCode, ms per key). Migration
  `20260101060000_intel_pro_p19`.
- **Orgs**: POST/GET /v1/pro/orgs; create → tx(org + FREE sub) then OWNER
  membership; member gate on every org route; role ranks (VIEWER<ANALYST<
  ADMIN<OWNER) for member mgmt + key ops; staff verify via
  POST /orgs/:id/verify {approve} → verificationStatus + audit.
- **Dashboard** (/v1/pro/orgs/:id/*): overview (totals, verification +
  category + area breakdowns), incidents, stats, history, reports feed,
  monitors CRUD, export (?format=json|csv — anonymized columns only),
  members, api-keys, usage (recent calls w/ status+latency, by-endpoint
  counts).
- **Intelligence API** (/v1/data/*): X-Api-Key → sha256 lookup → scope
  check → Redis per-min + daily quota → api_usage_logs row (even on
  deny/throttle). Endpoints: intel (cursor feed), geo/summary, incidents,
  categories/stats, history — all through the anonymized projection:
  no author identity, no coordinates, PUBLIC+published only, media as
  counts.
- **Web** /pro (org list + create modal) + /pro/[id] dashboard
  (overview cards, monitors, members, keys mint-once display, usage
  table, export via fetch+blob). "Pro" in shell nav.
- **Live E2E**: org→VERIFIED; key minted (oi_live_ prefix, secret once);
  intel feed anonymized; geo/summary→403 without geo:read; stats+history
  OK; bad/absent key→401; 60/min cap→429s; usage rows logged w/ status;
  ANALYST mint→403; outsider org detail→403; revoke→subsequent call
  FORBIDDEN; CSV export no author columns.
- **Bugs found live**: MonitorDto.filter undecorated → whitelist-stripped
  (added @IsObject); createOrg response showed _count.members=0 (re-select
  after tx).
- Docs: docs/INTELLIGENCE-API.md (scopes, endpoints, privacy contract,
  quotas, billing seam).
- Tests 170/170 (15 pro specs). API tsc+eslint, web next build (/pro
  routes), flutter analyze clean. Deferred: plan-level quota enforcement,
  Stripe wiring, mobile Pro screens.

## OUR INTEL 2.0 — PROMPT 01: Atmospheric Intelligence Design (commit pending)

Complete visual transformation — layered glass surfaces over a living
ambient atmosphere, inside the established palette. No business logic,
API contracts or navigation architecture touched.

- **Tokens**: `glass` + `ambient` groups added to tokens.json; CSS vars
  `--oi-glass-{bg,solid,blur,border,edge}-*` + `--oi-ambient-*` in
  tokens.css (dark + light); `glass`/`ambient` exports in index.ts.
- **Glass system** (ui.css): `.oi-glass--primary/secondary/floating/
  ambient` — 18/10/24/2px blur, translucent fills, delicate border
  illumination (rgba(148,190,233,.14)), inset top-edge light.
  Progressive enhancement ONLY: solid fallback default, translucency
  inside @supports(backdrop-filter), hard solid under
  prefers-reduced-transparency.
- **Ambient layer**: `.oi-ambient` fixed under everything — 3 radial
  light fields (cyan/violet/teal at 10–16% alpha) + horizon fade;
  36/44/52s transform-only drift; frozen under prefers-reduced-motion.
- **Cards**: edge-light + shadow-1, interactive hover = -1px lift +
  shadow-2 + stronger border. New --oi-shadow-4.
- **Shells**: glass left rail + glass bottom nav (web); ambient +
  blurred AppBar + glass BottomAppBar (mobile, extendBody+BackdropFilter).
- **Screens**: sticky glass page-head via ScreenStub (all screens);
  auth = floating glass card + brand over full ambient; map hotspot
  panel floating glass; clips action rail/comments/FAB; live cards +
  chat rail + pins; AI chat bubbles/input bar/cites; pro cards/stats/
  key-reveal; profile edit sheet floating glass.
- **Mobile**: lib/design_system/glass.dart — GlassPanel (4 variants,
  GlassConfig blur kill-switch + reduce-motion honor), AmbientBackground
  (controller never starts when reduceMotion). ScreenScaffold body
  ambient — every screen inherits.
- Accent CTAs → 135° gradient + colored ambient glow (sparingly).
- Docs: docs/design/ATMOSPHERIC-INTELLIGENCE.md; before/after shots in
  docs/design/{before,after}.
- Verified: next build 28 routes clean, web tsc clean, flutter analyze
  clean. Caveat: headless screenshots can't do backdrop-blur/WebGL —
  glass translucency + map tiles verify in a real browser.

## OUR INTEL 2.0 — PROMPT 02: Motion & Spatial Interaction

Reusable motion language on top of the existing token pipeline. Full spec:
docs/design/MOTION-SYSTEM.md.

- **Tokens**: motion.named extended (cardPress, navIndicator, screenEnter,
  staggerStep, fabPresent, successPop, errorNudge, liveRing); emitted as
  --oi-motion-* in tokens.css; AppMotion durations already generated to
  tokens.dart. Rule: user-facing transitions ≤240ms; slow/slower ambient
  only.
- **Web** (ui.css): oi-page-enter on ScreenStub main (every screen),
  oi-stagger 30ms/item on feed, oi-nav-pill accent rail on active rail
  links, oi-press/card press scale, oi-pop/oi-nudge feedback classes,
  oi-live-ring expanding ring on live badges, .oi-fab floating control
  (applied to "N new reports" pill + clips +), oi-content-swap. All
  transform/opacity only; global prefers-reduced-motion collapses all.
- **Mobile** (design_system/motion.dart): AppCurves, OiMotion.reduce/.of
  reduced-motion gate, OiHaptics (nav/select/success/warning tiers),
  OiPressable (scale press, optional haptic), OiSuccessPop,
  OiPageTransition (fade+4.5% rise) wired via _oiPage pageBuilder on ALL
  pushed routes; tab branches keep IndexedStack state.
- **Floating nav** (shell.dart): 66px glass pill, safe-area margins,
  20σ backdrop blur + solid fallback, edge-light border + drop shadow,
  animated accent indicator + icon cross-fade, center 52px gradient
  Report circle (no overlap), haptics on taps.
- **Microinteraction coverage**: FilterChipOi animated active state +
  selection haptic (all filter chips), IntelCard press scale, live
  badges pulse+ring, buttons already had 0.97 press.
- Verified: web tsc clean, flutter analyze clean, home screenshot OK.
  Deferred: real-device frame profiling (docs note the only continuous
  animations are 3 transform-only ambient orbs).

## OUR INTEL 2.0 — PROMPT 03: Intelligent Intel Feed redesign (commit pending)

Home/feed rebuilt as the premium intelligence environment. All on existing
backend contracts; zero API shape changes.

- **Feed header** (ScreenStub new `head` slot): OUR INTEL wordmark + live
  scope chip ("Global · N active regions" from /v1/pulse children) +
  search + notifications + viewer avatar (→ /profile, /v1/users/me).
- **Segmented selector**: .oi-seg sliding-thumb pill (measured
  offsetLeft/offsetWidth, navIndicator emphasized curve) replaces filter
  chips; For You / Following / Global + Ranked⇅Latest toggle kept.
- **Discovery strip**: horizontal .oi-strip — TRENDING AREA cards from
  /v1/pulse children (flag+reports, → /trends?countryId=) and TOPIC cards
  from /v1/trends (→ /search/results?q=). Mobile mirrors it in home.dart.
- **IntelCard redesign** (packages/ui): avatar + displayName + @handle +
  verified tick + timestamp author row; plain-language status line under
  badges (per-status copy: UNVERIFIED "Nobody has independently confirmed
  this yet.", CORROBORATED "…similar observations.", VERIFIED "…meets our
  verification standard.", DISPUTED "…conflicting information."); stats
  show independent confirmations, updates (only >0), 📎 evidence count,
  comments; `actions` slot embeds the interaction row inside the card
  (border-top footer) with stopPropagation so taps don't open detail.
- **Layout variants** (variant prop, chosen by cardVariant()): compact
  (no media, <200 chars, no title → clamped desc), media-rich (≥2 images
  → oi-intel-gallery 1/2/3/4 grid with +N more tile), developing/incident
  (ACTIVE/DEVELOPING status → amber eyebrow banner + tint edge; incident
  = updates≥2 → accented updates stat), breaking (fresh<30m + ≥3
  confirmations → "⚡ Just in" eyebrow), standard fallback.
- **Interactions**: IntersectionObserver sentinel infinite scroll
  (600px rootMargin, Load-more button kept as fallback); "↑ N new
  reports" floating pill jumps to top + refreshes; "↑ Latest" pill FAB
  when scrolled >700px; feed state (items+cursor+scrollY) persisted to
  sessionStorage per segment+sort, 10min TTL, restored on remount.
- **Bug found live**: /v1/trends 500'd — scopeFrag referenced alias `r.`
  but the subquery table is `intel_reports s`; any restricted viewer or
  scope arg broke it. Fixed alias; verified 200 with data.
- **Mobile** (home.dart): segments reduced 4→3 per spec (Local dropped
  from tabs), TabBar restyled to accent-pill indicator, avatar action
  → profile, _DiscoveryStrip (TRENDING AREA / TOPIC cards → trends /
  search), IntelCard gained developing eyebrow + amber edge + plain-
  language status hint (_statusHint map).
- Verified: api build + 170/170 tests (pulse bug fixed live), web tsc +
  next build clean, flutter analyze clean, feed screenshot confirms
  header/strip/selector.

## OUR INTEL 2.0 — PROMPT 04: Immersive Intel Map (commit pending)

Map rebuilt as a floating-control intelligence surface over a dark basemap.

- **Basemap**: CARTO Dark Matter raster (dark_all) replaces OSM bright
  tiles on web + mobile; NEXT_PUBLIC_MAP_TILE_URL env override, OSM kept
  as documented fallback; attribution "© OpenStreetMap contributors ©
  CARTO". MAP-PROVIDERS.md updated.
- **Floating chrome** (all glass-floating, map unobstructed):
  geo-search pill (top-center) → /v1/geography/search debounced 250ms →
  representative-point flyTo (flyTo 1.4s, or jumpTo in lite); collapsible
  Filters panel (top-left, active-count badge) with Category / Time /
  Status / Layers / Performance groups; Hotspots panel bottom-left
  (toggleable); atmospheric vignette overlay (pointer-events none).
- **Markers**: category-colored dots with white halo; amber ring AND a
  gentle rAF-driven expanding pulse ring on DEVELOPING/ACTIVE/ESCALATING
  only (~5.7s sine, radius 12→20, opacity 0.55→0); clusters get amber
  stroke when developing_count>0; count labels haloed.
- **Marker preview**: glass floating card anchored to marker (re-projects
  on map move), geo path, category chip, title, clamped desc,
  verification badge + incident + reltime, "Open Intel →" accent button +
  Follow area + close; easeTo(300ms) on select.
- **Exploration**: /v1/geography/search hits all levels
  (country/region/city/neighbourhood=locality/landmark) →
  representative-point flyTo; country centroid falls back to
  ST_Collect(child geometry) when no boundary polygon (US seed verified).
  Geolocate control retained — GPS never required for search explore.
- **Heatmap**: density now a real maplibre `heatmap` layer (weight=count,
  teal→cyan→violet ramp, zoom-scaled radius/intensity) labelled "report
  density — never severity" in panel + caption; respects all filters so
  category-specific density works.
- **Lite mode**: persisted localStorage 'oi-map-lite' (+auto-on under
  prefers-reduced-motion): kills pulse rAF, vignette, density+hotspot
  fetches, easeTo/flyTo→jumpTo, smaller markers (mobile).
- **Mobile** (map.dart): same dark tiles, floating GlassPanel search +
  results list, collapsible Filters FAB+panel, _IntelMarker pulse ring
  (AnimatedBuilder, 1.8s), glass preview bottom sheet, lite mode via
  SharedPreferences.
- **Bug found live**: map boot crashed without WebGL — wrapped
  maplibregl.Map in try/catch → glass fallback panel (lite-mode story).
- Verified: api tsc+build, web tsc+next build clean (map route 280kB),
  flutter analyze clean, all geo endpoints verified live; headless
  screenshot can't render WebGL — visual check needs a real browser.

## OUR INTEL 2.0 — PROMPT 05: Premium Report Composer (commit pending)

Composer rebuilt as a floating progressive workspace — same contracts,
same draft/media pipeline, friendlier surface.

- **API**: POST /v1/ai/compose-suggestions (auth) — runs advisor
  classifyText on draft text → maps suggested keys to live
  category/subcategory ids, extractive first-clause title suggestion
  (word-boundary ≤80 chars), related DEVELOPING/ACTIVE incidents scoped
  by geo+suggested category. Advisory boundary preserved: suggestions
  only, never mutations. Verified live (fire → Emergency→fire 45%).
- **Web** (/report): no longer a ScreenStub — centered floating-glass
  card over ambient, animated gradient progress segments, hero question
  per step ("What's happening?" / "Where did it happen?" / "What does
  it concern?" / "Got photos or video?" / "Ready to publish?").
- **Progressive**: 8 steps → 5 (Describe, Where, What, Media, Review) +
  done. All state survives back-navigation.
- **Friendly language**: "This report is…" type chips (plain-language
  labels), "How precise should the location be?" (area-enough vs
  exact-spot → reveals address+coords), "State or region" etc.
- **Smart suggestions**: debounced 800ms → dismissible .oi-suggest chips
  (dashed teal) — headline, category w/ confidence %, related-incident
  card on review. All rejectable; applying writes real ids.
- **Location**: unified /v1/geography/search field (country→landmark),
  recents persisted (localStorage oi-composer-geo-recent, max 6),
  collapsible browse cascade, breadcrumb strip w/ flag, event time.
- **Media**: drag-drop zone + picker, XHR PUT with real % progress bars,
  image thumbnails, per-item status + remove.
- **Draft recovery**: server autosave + localStorage mirror
  (oi-composer-draft: fields+step+draftId) restored on mount
  ("Draft restored"); cleared on publish so nothing double-submits.
- **Publish**: animation gated on backend confirm — gradient check +
  expanding ring (oi-pop + oi-live-ring ×2) + gradient publicRef.
- **Mobile**: same 5-step consolidation; hero steps; geo search field
  hits /v1/geography/search with recents via SharedPreferences;
  precision ChoiceChips; suggestion chips wired to same endpoint;
  local draft mirror (oi_composer_draft) restored + cleared on publish;
  OiSuccessPop on the done step, OiHaptics on select/publish; review
  shows real IntelCard preview.
- Verified: api tsc+build+170/170 tests, web tsc+next build (28 routes),
  flutter analyze clean, endpoint verified live, screenshot
  docs/design/after/composer.png.

## OUR INTEL 2.0 — PROMPT 06: Everyday UX — Simplification & Plain Language

- **Language contract**: docs/design/LANGUAGE-STANDARDS.md — vocabulary
  table (don't-say→say), six rules, error-message pattern
  (what went wrong + reassurance + next step). Staff surfaces keep
  technical terms; consumer surfaces go plain.
- **plain.ts / plain.dart**: shared glossary (7 concepts: intel,
  verification, corroboration, evidence, developing incident, following
  a place, anonymous reporting) + friendlyError() mapper — regexes
  transport/HTTP errors → reassuring plain messages with retry hints.
  Applied to feed, intel detail, composer publish, auth sign-in/register.
- **Onboarding**: 4-slide first-run flow (what OI does → discover/follow
  → publish + why location → verification + notifications), skippable,
  persisted (oi-onboarded / SharedPreferences), restart from Settings →
  Help. Web: glass overlay in app shell. Mobile: /onboarding route pushed
  once from Home.
- **Guided tour**: spotlight Tour component — dimmed backdrop + accent
  focus ring over live data-tour anchors + floating step card; 4 steps
  on the home feed; gated on onboarding completion, completed tours
  never reshow (oi-tour-<id>), restartable via Settings → "Take the
  tour again" (oi-start-tour CustomEvent).
- **Contextual hints**: dismissible persisted Hint/OiHint (oi-hint-<id>)
  on feed (segments), map (tap a marker), intel detail (confirmations
  aren't likes — both platforms).
- **Language fixes applied**: "Confirm observation"→"Confirm what you
  saw", "add corroboration or context"→"share what you saw or know",
  "corroborate your report"→"support your report", feed purpose →
  "Reports from people and places you follow", map purpose → "tap a
  marker to peek".
- **A11y**: global :focus-visible ring, .sr-only, tour/onboarding
  role=dialog + aria-modal, seg already role=tablist, mobile nav items
  get Semantics(button,selected,label), OiHint carries Semantics label.
- **Bug found**: dev overlay "1 Issue" = duplicate React keys on
  discovery topic cards (two "General" topics) → keyed topic+index.
- Verified: web tsc + next build clean, flutter analyze clean,
  screenshot after/onboarding.png.

## OUR INTEL 2.0 — PROMPT 07: Intelligent Navigation, Discovery & Guidance

- **QuickActions** (components/quick-actions.tsx + .oi-qa CSS): floating
  ⚡ speed-dial bottom-right on every app screen — Report something /
  Search an area / View nearby Intel / Saved reports / Follow a
  location. Contextual (action for the current route is hidden),
  customizable (⚙ Customise checkboxes → oi-qa-hidden), staggered
  entrance, glass menu with solid fallback.
- **Search discovery state** (search/page.tsx): before first query —
  Recent searches (oi-search-recent, max 8, clearable), Trending topics
  (/v1/trends, client-deduped), Places with new reports (/v1/pulse
  children → /trends?*Id=), Browse-by-topic category chips (run filtered
  search immediately). Results surface unchanged (NL parse + reports/
  people/places + filters).
- **Geo breadcrumbs**: trends scope trail restyled to .oi-crumbs
  (🌍 Global › country › area › *current*, clickable ancestors, flag on
  country, aria-label). Mobile TrendsScreen gained the same scope model:
  _scope params on trends+pulse, crumb row (Global › … › current),
  drill-down FilterChipOis for children with reports>0.
- **Contextual assists**: intel detail — "Want updates about this area?
  Follow <deepest entity>" (POST /v1/social/geo/{TYPE}/{id}/follow,
  landmark>locality>adminArea>country precedence); feed empty state —
  "Looking for something nearby? Open the map" link under EmptyState.
- **Mobile quick actions**: long-press the center Report circle →
  glass-bottom-sheet with the same five actions + select() haptic;
  tooltip hints at the gesture.
- **Mobile search**: recents persisted (oi_search_recent, max 8,
  clearable) + live trending topics + places-with-new-reports chips —
  replaced the three hardcoded LocationPills.
- Consistency: drafts protected (composer PopScope + server autosave +
  oi-composer-draft mirror from P05), feed state session-restored (P03),
  tab state via IndexedStack (P02).
- Verified: web tsc + next build clean (28 routes), flutter analyze
  clean, screenshot docs/design/after/search.png (real trends/pulse data).

## OUR INTEL 2.0 — PROMPT 08: Community Participation & Healthy Engagement

- **Schema** (migration 20261231270000_community_p08 — applied via
  `migrate deploy`; `migrate dev` CANNOT run here: 20260101* migrations
  sort before `init` on the shadow DB → P3006. Also note `next build`
  overwrites .next/ while the dev server runs → CSS 404s → always
  restart dev.sh after a prod build):
  - community_missions: title/summary/categoryId?/countryId?/adminAreaId?/
    goal/startsAt/endsAt. Participation computed live (no join table).
  - geo_follows.collection_id → collections (SetNull) — WATCH
    collections group existing geo follows.
- **Seed**: 4 dev missions (road conditions→traffic, flooding→weather,
  broken infrastructure→infrastructure, community events→community).
- **GET /v1/community/missions** — active missions w/ live report counts
  (category+geo+window match) + viewer's own count.
- **GET /v1/community/achievements** — 7 computed milestones (first
  report/evidence, observer×5 confirms, helpful neighbour×3 updates,
  explorer×3 areas, consistent×4 weeks, researcher×3 VERIFIED) — real
  counts, VERIFIED only counts for researcher.
- **GET /v1/community/contributions** — reports/verified/evidence/
  confirmations/updates/comments + top areas + missions contributed.
- **GET /v1/community/digest** + **PATCH /v1/community/digest-optin** —
  last-7d most-reported areas (labelled volume≠verdict), VERIFIED
  reports, recently resolved, active missions; opt-in persisted in
  user_preferences.notifications.weeklyDigest.
- **Collections**: create accepts kind CUSTOM|WATCH; DELETE /:id;
  POST/DELETE /:id/areas manage geo follows filed under a watchlist.
- **Web**: /missions (progress bars, "n from you", → /report), /digest
  (opt-in toggle + popular-vs-verified hint), /collections rebuilt
  (create + watchlists w/ geo search add + followed places w/ alert
  frequency Straight away/Digest/Off + unfollow), profile contributions
  grid + achievements grid + .oi-celebrate unlock toast (oi-ach-seen).
  Nav rail gained Missions + Digest.
- **Mobile**: profile _CommunitySection (stats + achievements + links),
  MissionsScreen + WatchlistScreen (frequency menu + unfollow), routes
  /missions + /watchlist.
- friendlyError learned bearer/missing-token → sign-in message (both).
- Verified: 170/170 tests, api+web tsc, next build (30 routes),
  flutter analyze, endpoints curl-verified, after/missions.png.

## OUR INTEL 2.0 — PROMPT 09: Adaptive Network Engine + Offline Experience

- **Web `lib/net.ts`** — NetMonitor classifies excellent/good/limited/
  poor/offline/unknown from navigator.onLine + Network Information API
  (effectiveType, saveData) + observed request latency (p75 over 90s
  window) + failure rate (≥60% of ≥3 recent failures → offline, even if
  "connected"). `withRetry`: exponential backoff 300→600→1200ms cap 4s,
  ±40% jitter, 4xx never retried, per-attempt AbortController timeout
  (6s constrained / 12s normal). `useNetwork()` → stable NetState
  snapshot via useSyncExternalStore. `net.simulate(q|null)` = QA hook
  for simulated 2G/poor/offline testing.
- **Web `lib/api.ts`** — records every attempt into the monitor,
  per-attempt timeout, GET/PUT/PATCH/DELETE retry automatically, POST
  only when caller marks it safe (publish-by-draftId is; draft-create
  isn't — a retried create would duplicate).
- **Web `lib/offline.ts`** — timestamped localStorage cache (feed pages,
  intel details, /users/me; `cacheAge` "may be out of date" labelling)
  + Outbox: queued reports persist text in localStorage, media blobs in
  IndexedDB (`oi-offline/blobs`). Flush on `online` event + 60s sweep +
  launch: auth revalidated, media re-uploaded via sign→PUT→complete,
  publish once; 4xx → failed (no retry), transport → stays queued.
- **Composer (web)** — MediaItem keeps its File; publish network-failure
  (status 0) → `outboxEnqueue(draftBody(), files)` → distinct "Saved on
  this device / waiting to send" panel (NOT the published animation —
  publicRef only renders after backend confirms during flush, promoting
  the queued state live).
- **`components/net-status.tsx`** — banner mounted in (app)/layout:
  offline / weak / back-online messages + pending-outbox chip + Data
  Saver note; friendly copy only, aria-live.
- **Feed (web)** — first page cacheSet on reset; on failure → cacheGet
  restore + "📥 saved reports … may be out of date" marker; discovery
  strip skipped when constrained; gallery capped at 2 thumbs.
- **Intel detail (web)** — report cached on view; offline shows cached
  copy + stale marker.
- **Settings (web)** — DataSaverRow switch (persisted oi-data-saver;
  platform saveData also honored; caption shows "on automatically —
  connection is weak" when constrained).
- **Mobile `lib/app/net.dart`** — NetMonitor (ChangeNotifier):
  connectivity_plus transport + same observed-latency/failure
  classification, SharedPreferences `oi_data_saver`, `withRetry` (same
  backoff contract). **`lib/app/offline.dart`** — SharedPreferences
  cache + Outbox (ChangeNotifier): media bytes → files in app docs dir,
  same sign→PUT→complete flush, idempotency key per item.
- **Mobile `api.dart`** — `call()` records samples + `.timeout(net.
  timeout)`; idempotent methods auto-retry, POST opt-in (`retry:true`
  on publish). `headers` param for Idempotency-Key.
- **Mobile UI** — `OiNetBar` in shell body (offline/weak/data-saver/
  pending-copy), Data Saver SwitchListTile in settings, feed cache +
  stale marker + discovery gated + images hidden on poor/offline,
  intel detail cached copy, clips: no autoplay/prefetch when
  constrained — tap poster to load (`_ensureController(force:true)`),
  composer queues offline (report + media bytes) → honest "Saved on
  this device" panel that live-promotes to published on flush
  (ListenableBuilder on Outbox).
- **New deps** — connectivity_plus ^6.1.4, path_provider ^2.1.5.
- **Verified**: web tsc + next build clean (30 routes), flutter analyze
  clean, dev restarted post-build, screenshot after/data-saver.png.
  Simulated-condition testing: `net.simulate('poor'|'offline'|null)` in
  the web console; Chrome DevTools throttling for end-to-end.

## OUR INTEL 2.0 — PROMPT 10: Low-End Device Optimization (Adaptive Perf Profiles)

- **Web `lib/perf.ts`** — DeviceCaps (deviceMemory GB, cores, dpr+raster
  px, GPU renderer via WEBGL_debug_renderer_info probe, hwAccel probe,
  platform, storage estimate, prefers-reduced-motion — never brand).
  Scored classify: RAM≤2→+3/≤4→+1, cores≤4→+2/≤6→+1, no-hwaccel→+4,
  weak-GPU regex→+3, >4MP raster on weak GPU→+1, reduced-motion→+2;
  ≥4 lite / ≥2 balanced / else full. Mode persisted `oi-perf-mode`
  (auto default), `data-perf` + `data-perf-mode` on <html>,
  `perf.simulate()` QA hook, usePerf() via useSyncExternalStore.
- **Web CSS** — `[data-perf='balanced']` halves glass blur radii;
  `[data-perf='lite']` swaps `--oi-glass-bg-*` tints for the documented
  `--oi-glass-solid-*` fallbacks, zeroes every `--oi-motion-*`/blur
  token, flattens shadows, hard-kills residual backdrop-filter +
  vignette/ambient layers — profile is a pure CSS switch.
- **Web wiring** — PerfModeCard (Auto/High/Balanced/Lite + detected-caps
  line + honest lite explanation) in settings; map auto-enters lite on
  lite profile; feed treats lite as constrained (2 thumbs, no discovery).
- **Mobile `lib/app/perf.dart`** — PerfMonitor: RAM from /proc/meminfo
  (no plugin), cores from Platform.numberOfProcessors, raster px +
  reduceMotion from PlatformDispatcher; same scoring; `oi_perf_mode`.
- **Mobile wiring** — GlassConfig.blurAllowed now consults perf
  (lite → never blurs; GlassPanel sigma × blurScale 1/0.55/0);
  AmbientBackground skips its controller unless FULL; map `_lite`
  auto-on; clips tap-to-play under lite; feed `cacheWidth` decode cap
  (lite 480 / balanced 720) + tight `cacheExtent` 400; settings
  SegmentedButton + detected-caps caption. PerfMonitor installs in
  main() with WidgetsFlutterBinding.ensureInitialized.
- **Degradation honesty** — every keeps information: no-GPU →
  lite automatically; map fail → glass fallback panel; video →
  tap-to-play; GPS/camera → manual paths (unchanged).
- **Report** — docs/design/PERF-PROFILES.md: signals, scoring, profile
  matrix, representative-device table (A03s/Redmi A2 → LITE … flagships
  → FULL), verification recipe.
- **Verified**: web tsc + next build (30 routes), flutter analyze,
  headless screenshot verifies the chain live (detected "no hardware
  GPU → lite" under --disable-gpu — correct classification).

## OUR INTEL 2.0 — PROMPT 11: Media Intelligence (optimized pipeline)

- **Worker** — image variant ladder tiny/thumb/standard/hires in WebP +
  AVIF mirrors, no upscaling, EXIF stripped at encode, immutable
  Cache-Control, sha256 per variant + `processing_meta` column; video
  poster + 240p/360p/720p h264 renditions.
- **Uploads** — client canvas compression (`lib/upload.ts`, strips EXIF
  at source), XHR progress+retry, real S3 multipart sign/parts/complete/
  abort with server ListParts etag fallback; sessions in `upload_meta`.
- **Delivery** — `VariantImg` <picture> negotiates AVIF/WebP by slot×DPR;
  mobile clips picks smallest rendition when constrained/lite.
- **Integrity** — byte-sniff gate + original+derivative hashes; metadata
  policy: EXIF kept on original only, never on derivatives.
- **Doc** — docs/design/MEDIA-PIPELINE.md with measured benchmarks.

## OUR INTEL 2.0 — PROMPT 12: Startup + Performance Overhaul

- **Telemetry** — `POST /v1/telemetry` (public, ≤100 events, 240/min/IP,
  2000-key cap) + staff `GET summary` p50/p95/errorRate, 512-sample
  reservoirs.
- **Web** — `lib/metrics.ts` collector (sendBeacon flush), GET dedupe in
  `lib/api.ts`, feed persistent-cache render-then-sync, SkeletonCard on
  cold load, `.oi-feed-slot` content-visibility, Diagnostics card in
  settings.
- **Mobile** — `metrics.dart`, first-frame mark, `_restoreThenLoad`,
  `_FeedCardSkeleton`.
- **Doc** — docs/design/PERF-BENCHMARKS.md (feed warm 18ms/cold 87ms,
  intel 64ms, payload 18.7→1.7KB gzip).

## OUR INTEL 2.0 — UX loop + PROMPT 13: Personalization

- **Loop-around scroll** — end-of-feed refetches first page (web +
  mobile); guarded for short feeds; "caught up" marker rows.
- **Header** — `.oi-page-head` now true sticky glass; rail `overflow-y`
  fix; brand mark on ScreenStub heads; FAB/bottom-nav clearance.
- **Comments** — backend decorates with `reactionCounts` +
  `viewerReactions` + `replyCount` (one groupBy + one lookup);
  CommentItem reaction chips (viewer-active state), inline reply,
  lazy reply loading; PUT/DELETE `/v1/comments/:id/reactions/:kind`.
- **P13 schema** — `user_preferences.personalization` JSONB column;
  `PATCH /v1/users/me/personalization` merge-patch (4KB cap).
- **Adaptive feed** — rankedPage adds EXISTS boosts: category follows
  +0.9, geo follows (locality/area/country) +0.7 — no row duplication.
- **Web prefs** — `lib/prefs.ts` typed prefs (defaultSegment/sort/
  density/autoplay/motion/guidance) localStorage mirror + server sync;
  `/preferences` page (feed defaults, density, autoplay, motion,
  guidance + geo/topic follow pickers); feed lazy-inits from prefs +
  `data-density`/`data-motion` attrs; pinned-nav shortcuts; Hint/Tour
  honor `guidance`; clips+slide autoplay gated.
- **Mobile prefs** — `lib/app/prefs.dart` (SharedPreferences mirror,
  merge-patch sync on `refreshMe`); Settings Preferences section;
  home TabController initialIndex + Latest from prefs; feed density;
  clips autoplay gate; OiHint gated on `guidance`.
- **Rule** — personalization never infers sensitive traits (politics,
  religion, ethnicity); only explicit follows + interaction signals.
- **Verified**: 170/170 API tests, api/web tsc, next build,
  flutter analyze, PATCH+boost+comment reactions live.

## OUR INTEL 2.0 — PROMPT 14: Polish + cross-device QA

- **Feed jank fix** — `.oi-stagger` removed from feed wrapper: its
  `oi-rise` entrance animation was deferred by `content-visibility`
  and re-fired per-card during scroll. Loop scroll now `behavior:
  'auto'` (smooth forced all skipped slots to render at once).
- **Icon consolidation** — single source of truth: `packages/ui/
  src/components/icons.tsx` (~35 stroke glyphs incl. action icons +
  play/pause/volume/mic). `apps/web/components/icons.tsx` is a
  re-export shim. Shared components (CommentItem, IntelCard, StatCard,
  VerificationBadge, StateViews, ProfileCard, SearchField) + all web
  pages + admin swept — emoji count 0. Fixed corrupted `�` glyph in
  IntelCard stats row. `Svg` helper now honors `style` prop.
- **Settings build fix** — server component had `onClick` rows;
  converted to `<Link>`s (32-route build green).
- **Disproven**: onboarding modal overflow = headless Chrome 500px
  min-viewport artifact (CDP-verified centered); `map/points` 404 =
  wrong URL (markers/density/hotspots); `usePrefs` safe.
- **Auth note** — login DTO field is `identity` (email or handle).
- **Doc** — docs/design/P14-QA-REPORT.md: issue table, endpoint sweep,
  a11y + viewport + network matrix, known issues, remediation list.
  Screenshots in docs/design/after/p14-*.png.

## OUR INTEL 2.0 — PROMPT 15: AROUND YOU (local discovery)

- **API** — `MapService.around()` + `GET /v1/map/around` (`AroundQueryDto`:
  lat/lng, localityId/adminAreaId, mode, radius, categoryId). Anchor
  precedence: explicit coords/entity > popular locality (Redis-cached,
  ~8s cold→ms) > viewer homeLocality. Mode radii: 6/15/45/160km +
  CUSTOM 2–500. Returns sections {incidents, developing, community},
  72h timeline, suggestions {nearest localities by `ST_Distance`,
  in-scope categories}, stats, `restricted` flag, and follow target
  (`POST /v1/social/geo/:type/:id/follow`). Diplomatic filter applied;
  anonymous Lagos scope correctly returns `restricted: true`.
- **Web** — `/around` (apps/web/app/(app)/around/page.tsx): floating
  selector (geolocate + geography/search picker), mode seg
  Around/Neighbourhood/City/Region/Custom, distance-labelled cards,
  category chips, mini-map, activity timeline, nearby-areas strip,
  follow shortcut; browsable anonymously. Request-sequence guard stops
  the slow popular-anchor call overwriting an explicit anchor.
  `.oi-seg` scrolls horizontally on narrow widths. Rail + prefs pins +
  `IAround`/`ILocate` icons.
- **Mobile** — `screens/around.dart` (722 lines, flutter_map mini-map,
  `RichAttributionWidget`), `/around` route + Profile entry row;
  `geolocator ^14.0.2` + iOS `NSLocationWhenInUse` + Android
  FINE/COARSE location perms; anchor persisted to SharedPreferences.
  Mobile `VerificationBadge` needs lowercase status keys — mapping in
  around.dart.
- **Verified** — 4/4 map specs (Redis mock added to makeSvc), api/web
  tsc, flutter analyze, live NYC anchor returns 19 scoped reports +
  suggestions; Lagos anon → restricted flag. Screenshots
  docs/design/after/p15-*.png.

## OUR INTEL 2.0 — PROMPT 16: INCIDENT ROOMS

- **Schema** — `incident_follows` (userId+incidentId unique, frequency
  INSTANT/DIGEST/MUTED mirroring geo/topic follows). Migration
  `20261231300000_incident_follows_p16`. `Comment.incidentId` already
  existed — incident discussion needed no schema change.
- **API** — `GET /v1/incidents/:id/room` aggregate: incident header,
  stats (reports/contributors/evidence/updates/comments/followers/
  verifiedPct), verification mix, original+related reports (contributor,
  eventAt, evidence w/ latest review status, media, per-report updates),
  merged chronological timeline (reports + report updates + staff
  updates + outbox status transitions), viewer follow state, `restricted`
  diplomatic flag. Follow endpoints POST/DELETE/PATCH `/v1/incidents/:id/
  follow` (frequency). Staff `POST :id/updates` emits
  `incident.update_posted`. `linkReport` now emits
  `incident.report_linked`. Intel detail payload includes `incidents[]`
  so reports chip-link into their room.
- **Discussion** — `GET/POST /v1/incidents/:id/comments` in
  InteractionsService reusing `decorateComments` (reaction counts,
  viewer state, reply previews).
- **Relay** — new handlers: report_linked / update_posted /
  status_changed / comment.added → `incidentFollow` fan-out per
  frequency + diplomatic `canAccess`; incident.resolved now also hits
  room followers. Realtime: `live` namespace `incident:{id}` rooms —
  gateway `subscribe {incidentId}` with country-fence check.
- **Web** — `/incidents` index (lifecycle filters, status chips) +
  `/incidents/[id]` room: gradient hero (status chip, ref, place,
  honest verification note, restricted banner, follow + frequency
  chips, share), 6-cell stat strip, sticky floating section nav,
  rail timeline (kind dots: report/update/room-update/status;
  submitted + occurred times, contributor, attachments, review
  status), attached-reports section (ORIGINAL tag), evidence + media
  grid, full CommentItem discussion; visibility-refocus resync.
  Rail entry + prefs pin + `.oi-room-*` CSS block; intel detail shows
  `oi-room-chip` links.
- **Mobile** — `screens/incidents.dart` (list + room: hero, stats,
  timeline, reports→intel, evidence, discussion, follow + ChoiceChip
  frequencies), `/incidents` + `/incidents/:id` routes, Profile entry.
- **Verified live** — room payload (9 reports/1 update/1 comment),
  link → outbox → INCIDENT notification to INSTANT follower, PATCH
  frequency, self-comment skip. 170/170 API tests, api/web tsc,
  flutter analyze. Screenshots docs/design/after/p16-*.png.

## OUR INTEL 2.0 — PROMPT 17: DAILY BRIEFING (+ comment UX fix)

Personalized editorial digest generated strictly from real platform
data — followed geo/topic/incident scope, verified kept apart from
unverified community submissions, source links on every item.

- **Schema** — `NotificationKind.BRIEFING` + `TargetType.BRIEFING`
  (enum-value migration `20270101100000_briefing_enums_p17`). Prefs
  live in `user_preferences.personalization.briefing` (JSONB merge —
  no table).
- **API** — `modules/briefing/`: `GET /v1/briefing?kind=` (MORNING/
  EVENING/WEEKLY/MANUAL windows 14h/14h/168h/24h), `GET/PUT
  /v1/briefing/preferences` (enabled windows, local times, weeklyDay,
  tz, include{country,adminArea,locality,category}Ids), `POST
  /v1/briefing/generate` (manual + `briefing.ready` outbox). Scope =
  geoFollows ∪ prefs.include ∪ homeLocality fallback → global
  (personalized:false). Sections: developments{verified,unverified}
  (corroboration-ranked), incidents (followed rooms with new linked
  reports + staff updates in window), community (ANNOUNCEMENT),
  resolved, trending (category×area volume), mapPoints (ST_X/ST_Y).
- **Scheduler** — `BriefingScheduler` 60s tick scans prefs docs,
  computes local-time windows via Intl tz parts, emits
  `briefing.ready`; `lastSent{kind}:{at,bucket}` jsonb bookkeeping =
  at-most-once per local-date window, restart-safe. Relay handler →
  BRIEFING notification (targetType BRIEFING → /briefing) + realtime.
- **Web** — `/briefing` editorial page: masthead (weekday date, scope,
  window, generated-at, honest "not personalized" note), kind
  segment, Generate now, Schedule panel (window toggles + time/day
  pickers + tz + include pickers: geography search chips + category
  FilterChips), maplibre map snippet, section headers (rule glyph),
  compact intel cards (category color, VerificationBadge, place,
  reltime, counts, "community submission" flag, Source ref link),
  incident-change cards (status tone, new reports/updates, update
  excerpt), resolved cards, trending chips. Rail entry "Your
  Briefing" + prefs shortcut pin. `.oi-brief-*` CSS.
- **Notifications fix** — INCIDENT target now routes to
  `/incidents/:id` (was /intel), BRIEFING → `/briefing`.
- **Mobile** — `screens/briefing.dart`: masthead, kind ChoiceChips +
  Generate, verified/community-separated tiles → /intel, incident
  cards → /incidents, resolved, trending, schedule bottom sheet
  (SwitchListTiles + showTimePicker). Route /briefing, Profile entry.
- **Comment UX fix** — CommentItem redesigned: each comment owns an
  inline reply composer (input + post, no scroll-up) and all 4
  reaction kinds always visible; web intel + incident-room pages +
  design-system updated (`onReply`→`onPostReply`). Mobile
  `_CommentTile` is now stateful: reaction chips (UPVOTE/SUPPORT/
  INSIGHTFUL/URGENT toggle via PUT/DELETE /v1/comments/:id/reactions/
  :kind), inline reply field nested into the loaded tree.
- **Verified** — live: GET briefing sections populated (9-report
  incident, 8 map points), PUT prefs, POST generate → outbox →
  BRIEFING notification. 170/170 API tests, api/web tsc,
  flutter analyze. Screenshots p17-briefing{,-m}.png.


## OUR INTEL 2.0 — PROMPT 18: INTERACTIVE ONBOARDING & LEARN-AS-YOU-GO
Adaptive education layer — onboarding, simulated guided examples,
searchable help centre, and exploration-aware hint suppression.
- **Learn model** — `apps/web/lib/learn.ts`: feature registry
  (`FEATURES`: key, label, demo flag), explored set persisted under
  `personalization.learn.explored[]` (server shallow-merge keeps the
  sub-doc safe), `markExplored(feature)` writes prefs → PATCH
  /v1/users/me/personalization; `isExplored` reads. Mirrors on mobile:
  `UserPrefs.explored` + `markExplored`/`isExplored` (app/prefs.dart,
  same `personalization.learn` doc).
- **Guided examples** — `components/demos.tsx`: `DemoPlayer` scripted
  stepper inside a modal framed with "EXAMPLE — nothing here is real
  or published"; five scripts (feed, map marker, report composer,
  follow a place, verification ladder) built from inert mock UI —
  zero API calls, nothing published. Completing a demo marks its
  feature explored. `DemoGrid` launcher cards.
- **Help centre** — `/help` (web) + `screens/learn.dart` `/learn`
  (mobile): searchable plain-language articles (15, five sections),
  demo grid/cards, adaptive "You haven't tried yet" chips driven by
  the explored set. Rail entry + prefs pin (web), Profile row +
  route (mobile).
- **Onboarding v2** — web `Onboarding` + mobile `OnboardingScreen`
  rewritten to the 5-concept sequence (discover / report / follow /
  help community / check status), last slide gains a "guided
  example" CTA → /help (web) / context.go('/learn') (mobile).
  Persistence unchanged (oi-onboarded / oi_onboarded).
- **Adaptive hints** — `Hint` + `Tour` gained a `feature` prop:
  explored features suppress their hints/tours automatically;
  dismiss still persists per-id (oi-hint-* / oi-tour-*). Mobile
  `OiHint(feature:)` same. `markExplored` wired into feed, map,
  report composer, around, clips, incidents, briefing, intel detail
  (web pages + mobile screens).
- **Verified** — web tsc, flutter analyze clean; screenshots
  p18-help{,-m}.png, p18-demo.png, p18-onboard.png.


## OUR INTEL 2.0 — PROMPT 19: MICRO-DELIGHT & PRODUCT PERSONALITY (+ pin merge)
Shared microinteraction + voice layer across web and mobile; warm,
clear, confident copy — never praise/gamification on sensitive events.
- **Pin merge** — "My Area" removed as a separate default/preset
  shortcut; it now lives nested under "Around You" (`.oi-pin-stack` +
  `.oi-pin-sub` "└ My area" → `/around?mode=NEIGHBOURHOOD`). Around
  accepts `?mode=` deep-links (applied via post-mount effect —
  useState initializers race hydration and leave aria state stale).
  Mobile: AroundScreen(initialMode) + `/around?mode=` route query +
  nested "My area" tile under Around You in Profile.
- **Web personality lib** — `lib/delight.ts`: `say.*` copy bank
  (published="Good find. Your report is now published.", queued,
  saved/unsaved, confirmed, followed/unfollowed, flagged,
  caughtUp="You're all caught up.", nothingHere="Nothing new in this
  area yet.", noResults, loading*), rotating LOADING_LINES, and
  `nudge()` — navigator.vibrate micro-haptic, silently no-ops where
  unsupported.
- **LoadingNote** (plain-ux.tsx) — contextual rotating loading line
  under skeletons ("Checking what's near you…", "Assembling your
  briefing…"); wired into feed, around, briefing, incidents, intel
  detail. Mobile: `LoadingNote` in states.dart (AnimatedSwitcher
  rotation) + `ScreenScaffold.loadingLabel` param (around,
  incidents list+room), briefing inline, feed skeleton footer.
- **First-use illustrations** — `IllusRadar`/`IllusCards`/`IllusPin`/
  `IllusBook` stroke-SVG scenes for EmptyState icon slots (feed,
  around).
- **Toast** — success toasts get a popping check glyph (ui Toast +
  ui.css). `.oi-chip` gained press scale + pop on active (animated
  filter selection). `.oi-swap` keyframes cross-fade the whole
  Around result surface keyed on anchor+mode (gentle location
  transitions).
- **Action feedback** — web: nudge on react/bookmark/confirm +
  notice copy (say.saved/say.confirmed), follow toast, briefing
  "Your briefing is ready." Mobile: OiHaptics sweep — around mode
  chips + follow, incident follow/frequency chips, intel
  react/bookmark/confirm (+ SnackBars: "Saved — find it in
  Collections.", "Confirmed — thanks for adding your sighting."),
  briefing kind chips + generate, learn demo Next/Done.
- **Publish** — web + mobile composer success headline → "Good find.
  Your report is now published."; offline queue copy → "Your report
  is saved. We'll send it when you're back online."; publish nudge.
- **Verified** — web+ui tsc, flutter analyze clean; screenshots
  p19-pins.png (nested pin), p19-around.png (?mode= deep-link).

## QC round — hydration, pin dropdown v2, report/flag UI, profile upgrade, click smoothness

- **Hydration fix** — `getToken()` evaluated during render diverged SSR/client
  (the reported crash on `/u/larryt`). Six sites converted to post-mount
  `useState` + `useEffect`: u/[handle], intel/[id], around, preferences,
  incidents/[id], ai. Feed/map were already effect-scoped.
- **`components/menu.tsx`** — shared anchored dropdown (label/hint/icon/danger
  items, Esc + backdrop close, `aria-haspopup="menu"`). The "Around You" pin is
  now a single pill that reveals a menu on click (Around You + My area →
  `/around?mode=NEIGHBOURHOOD`) — no always-visible nested sub-link. Caret
  rotates via `.oi-menu--open .oi-menu__caret`.
- **`components/report-dialog.tsx`** — shared flag dialog (Modal + reason
  Select + optional detail). Reasons constrained to the real
  `ContentReportReason` enum (6 values). Posts to `/v1/intel/:id/report` or
  `/v1/comments/:id/report` — real endpoints, no fake success.
- **Flag UI wiring** — feed card `…` → menu (Open report / Report this
  report); intel detail Report button + every CommentItem's flag action
  (new `onReport` prop, `--flag` action variant, threaded to replies);
  incidents room comments. Mobile: `showReportSheet` in
  design_system/components.dart (reason radios + detail) — intel report flag,
  `_CommentTile` flag chip (threaded to replies), incidents discussion rows.
- **Menu clipping fix** — `.oi-card` overflow:hidden and `.oi-feed-slot`
  content-visibility paint containment clipped open dropdowns. `:has()`
  rules unclip + raise the slot's stacking only while a menu is open.
- **Profile `/u/[handle]`** — rebuilt: hero card (avatar, verified name,
  handle, LocationPill, residency chip, member-since, follow + overflow
  block menu), stat strip, About card (location/residency/status rows),
  and a real Reports list with verification badge + source links +
  cursor Load more. Skeleton loading state.
- **API** — `byHandle` now falls back to a UUID lookup (fixes notification
  `/u/:id` links that 404'd). New `GET /v1/users/:handle/reports` —
  cursor-paginated published+public+non-anonymous reports with the same
  visibility/block guards as the profile. Refactored into
  `resolvePublicUser` + `assertViewable`.
- **Click smoothness** — raw `<a href>` internal anchors → next/link
  (SPA nav + auto prefetch): intel author link, room chips, sign-in,
  feed map link, pro report refs. Feed cards `router.prefetch` on hover.
  Hydration fix also removes the "first click eaten" symptom.
- **Verified** — api+web+ui tsc, flutter analyze, 170/170 api tests, live
  curl of both endpoints, screenshots qc-{profile,feed,pin-menu,card-menu,
  report-dialog}.png. Note: `profile.reportCount` denorm counter reads 0
  while the reports list is populated — stale seed data, not a UI bug.

## DIPLOMAT residency tier + profile v2

- **`DIPLOMAT` ResidencyLevel** — new top tier (rank 4) in the diplomatic
  access layer: clears every `CountryAccessPolicy`. Platform-granted only —
  excluded from `UpdateProfileDto` and all self-serve UI. Never demoted by
  `residencyVerified` in `effectiveResidency` (it's a classification, not a
  residency claim). Migration `20270102120000_diplomat_residency`.
- **Staff coverage** — any non-USER role passes `checkAccess` with reason
  `staff-coverage` (regional access only; no admin surface is gated by
  residency — diplomats remain regular users elsewhere).
- **Seeds + backfill** — demo users + all staff granted
  DIPLOMAT+verified in both seeds; live DB backfilled (19 accounts).
  Verified: anon `/v1/map/around` Lagos → restricted:true; admin → false.
- **Profile v2 (web)** — `.oi-profile-hero` (room-hero language: radial
  accent tint, 84px avatar, 24px name + verified, handle, member-since,
  LocationPill + `.oi-chip--diplomat` accent chip), inline stat divider
  (reports/followers/following + verified count when present), icon-row
  About card, reports list kept. `residencyVerified` added to
  PUBLIC_PROFILE_SELECT.
- **Profile v2 (mobile)** — `PublicProfileScreen` rebuilt: hero card
  (avatar, verified name, chips incl. Diplomat, follow + block overflow),
  stats card, icon About card, real reports list via
  `GET /v1/users/:handle/reports` with cursor Load more. Author names in
  intel detail + comments now tap through to `/user/:handle`.
- **Verified** — api+web+shared-types tsc, flutter analyze, 170/170 tests,
  live access check, screenshot qc2-profile.png.

## QC round 3 — feed hydration, Trends dead-end, profile v3

- **`/` hydration fix** — the feed page's `segment`/`sort` initializers read
  `getPrefs()` (localStorage) → SSR "for-you/ranked" vs client "following/new"
  diverged (aria-selected mismatch + the empty-state icon swap diff traced to
  the same re-render). Initializers now use server-safe constants; the
  existing post-mount sync effect applies real prefs. Same latent bug fixed
  in `briefing/page.tsx` (`signedIn` initializer). Verified: zero hydration
  errors + zero console errors on `/` via CDP.
- **Trends dead-end fixed** — `/v1/trends` items now carry `categoryId`,
  `countryId`, `areaId` (SQL emits them; category-less + 'general' groups
  merged via `MAX(c.id::text)::uuid` / `MAX(c.label)` — positional GROUP BY
  after a `country_id`-ambiguity + `max(uuid)` detour). `/trends` now renders
  a real "Latest reports" list (`/v1/feed/global` filtered by scope +
  selected category, `sort=new`, cursor Load more) between the trend rows and
  the drill-down chips — stories are always on-page. Trend rows are
  `aria-pressed` toggle buttons that filter the list (+scrollIntoView),
  capped at 8 with "Show all N trends". `?countryId=&adminAreaId=&localityId=
  &categoryId=` deep links apply post-mount (searchParams-in-initializer is
  the same hydration trap as `?mode=`). Feed "Topic" strip cards now
  deep-link `/trends?adminAreaId|countryId&categoryId` instead of a
  likely-empty text search.
- **Mobile parity** — new `TopicReportsScreen` (`/topic?name=&categoryId=
  &adminAreaId=&countryId=`) lists `IntelCard`s from `/v1/feed/global`;
  trend tiles, search topic chips and the discovery "TRENDING AREA"/"TOPIC"
  cards all deep-link to it instead of text search.
- **Profile v3** — `ACCREDITED DIPLOMAT`/`VERIFIED CORRESPONDENT`/
  `CORRESPONDENT` kicker over the name, avatar accent ring, stat hairline
  dividers, `a.oi-card` hover lift on report links.
- **`reportCount` root fix** — the denormalized `user_profiles.report_count`
  is never incremented anywhere; `PUBLIC_PROFILE_SELECT` now carries a
  filtered `_count.reports` (public, published lifecycle, non-anonymous) and
  `byHandle`/`search` map it over `profile.reportCount`. Live: larryt 0→23.
- **Dup React key** — `LocationHeader` keyed segments by name (two "Lagos"
  segments when area==locality); now `${i}-${part}`. Pinned-shortcut keys
  also gained href disambiguation.
- **Ops note** — a stale `dist/main` was squatting :3001 (watch child could
  not bind); killed + restarted `nest start --watch`.
- **Verified** — api+web+ui tsc, flutter analyze, 170/170 tests, live
  `/v1/trends` 200 + filtered `/v1/feed/global`, CDP console clean on `/`,
  screenshots qc3-{trends,trends-filtered,profile}.png.

## QC round 4 — Global-standard card uniformity

- **`lib/intel.ts` (web)** — shared `IntelLike` row type + `relTime`,
  `flagEmoji`, `intelVariant` (the feed's content-driven variant rules) and
  `toCardData` mapper. Feed, trends and profile pages all render the same
  `IntelCard` now — no more bespoke bare-card lists.
- **Trends page** — reports list renders real `IntelCard`s (LocationHeader
  flag + geo + category badge, author row, verification/status badges,
  plain-language hint, icon stats, incident/breaking/media variants).
  Trend rows show the platform `.oi-badge` category chip (colored via
  `var(--oi-cat-*)`) instead of plain text titles.
- **Profile `/u/[handle]`** — reports render `IntelCard` with the profile
  owner as author; `PUBLIC_REPORT_SELECT` gained `media` (READY, take 1)
  so evidence counts drive variants.
- **Mobile** — `PublicProfileScreen` reports swapped from bare ListTiles to
  the shared `IntelCard` (LocationHeader + status hint + stats), matching
  the TopicReportsScreen pattern.
- **Feed page dedupe** — dropped the local `relTime`/`cardVariant`/
  `flagEmoji`/inline card mapping in favor of `lib/intel`.
- **Verified** — web tsc, api tsc, flutter analyze clean; CDP screenshots
  qc4-{trends,trends-filtered,profile}.png show the standard card on all
  three surfaces.

## QC round 5 — platform-standard pass on secondary surfaces
- **Own profile `/profile` rebuilt** to the public-profile standard: hero
  card (kicker, ringed avatar, verified name, member-since, LocationPill +
  Diplomat chip), stat strip, icon-row About card (location / residency /
  email / phone verification), contributions StatCards, and the user's own
  reports rendered as real `IntelCard`s via `/v1/users/:handle/reports`
  (replaces the hard-coded "No reports yet" stub). Achievement tiles now
  render platform icons by `key` instead of API-shipped emoji; the unlock
  toast too. Edit profile moved from an inline bottom-sheet into the shared
  `Modal`; sign-out moved into the hero overflow `Menu`.
- **Clips** — brand overlay ("Our Intel Clips") + platform `EmptyState`
  for loading/error/empty; rail, action rail and `+` composer fab kept.
- **Around You** — action buttons no longer stack vertically
  (`oi-around-bar__actions` nowrap); `.oi-chip` gained `white-space:nowrap`
  + `flex:none` globally so strips scroll instead of wrapping mid-label.
- **Collections** — skeleton loading, primary Create button, shared
  `flagEmoji`; **Incidents** — country flag in room meta.
- **`/v1/users/me`** — `reportCount` now live-computed like the public
  select (denormalized column is never maintained); admin shows 10 not 0.
- **Mobile parity** — own-profile tab gained a real "Your reports"
  `IntelCard` list (was a dead EmptyView); clips empty/error states
  polished (icon + tonal retry).
- **Verified** — 170/170 api tests, api+web tsc, flutter analyze clean;
  CDP shots qc5-{profile,clips,around,collections,incidents,help}.png.

## QC round 6 — evidence submission, misclick guards, clips overhaul
- **Evidence public view** — `IntelEvidence.allowPublicView` (default true)
  gates visibility: non-author viewers only see `allowPublicView` items in
  `GET /v1/intel/:id` and `/v1/evidence/reports/:id`; submitters + staff
  always see their own (`mine` flag + `publicView` in the safe payload —
  `submitterId` no longer leaks).
- **Evidence upload** — new `POST /v1/evidence/reports/:id/sign` (any
  signed-in member, rate-limited, validates mime/bytes via media-policy)
  issues a presigned PUT + `storageKey`/`publicUrl`; `submit` accepts
  provenance fields + `allowPublicView`. Web `EvidenceDialog` (file pick,
  note, "Allow the public to view" consent checkbox, image optimize +
  sha256) and a mobile `_EvidenceSheet` (file_picker → sign → PUT →
  submit) both ride it.
- **Evidence display** — web intel detail renders an `.oi-ev` tile grid
  (image thumbs, kind icons, Reviewed/Pending + Private chips) with a
  lightbox `Modal` for playback; mobile renders an "Evidence trail"
  horizontal rail + fullscreen viewer (image zoom, inline video/audio
  via video_player).
- **Misclick guard** — confirm + upvote now arm on first tap (label →
  "Tap again to …", accent outline) and only commit on a second tap
  within ~3s. Web intel detail, mobile intel detail, and the mobile
  clip rail ("Sure?") all share the pattern.
- **QuickActions fab** hidden on `/clips` (it covered the clip rail).
- **ClipSlide overhaul (web)** — action rail rebuilt (glass `.clip-act`
  buttons, count labels, on-states, IFlag → shared `ReportDialog`
  replaces `window.prompt`), author row with avatar + display name +
  verified check + `oi-badge` verification pill, title/description, geo
  + category pills (flag emoji, `--oi-cat-*` color), clock/views/
  confirmations foot row, **CC captions toggle** (textTracks mode),
  comments sheet redesigned (avatars, profile links, relTime, styled
  composer), responsive breakpoints at 640px/900px.
- **Clips infinite scroll** — web + mobile: cursor pages prefetch near
  the rail tail; on exhaustion the feed loops seamlessly onto the newest
  page (last clip → most recent), with an in-flight fetch guard.
- **Verified** — 170/170 api tests, api+web tsc, flutter analyze clean;
  live curl e2e (sign → PUT → submit; anonymous sees only public items,
  owner sees both w/ `publicView:false`); CDP shots qc6-*.png.

## Governance — PROMPT 01 foundation (governance_foundation)

- **`ELECTORAL_ADMIN` role** — new `UserRole`; own `ELECTORAL` set in
  `staff-roles.ts` (joins nothing else); `ROLE_RANK` below PLATFORM_ADMIN
  so only platform/super admins can grant it. Admin panel mirror updated
  (`lib/auth.tsx` + grant dropdown).
- **Privilege hardening** — the five `role !== 'USER'` sites now use
  purpose sets: `CONTENT_STAFF` (intel/clips/media edit+sign),
  `DIPLOMATIC_COVERAGE` (restricted-country coverage), `LIVE_STAFF`
  (verified-only bypass). ELECTORAL_ADMIN inherits none.
- **Schema + migration** — `20270104120000_governance_foundation`:
  enums (JurisdictionLevel, ElectionStatus, CandidacyStatus,
  CommissionStatus, ChallengeStatus) + `NotificationKind.GOVERNANCE` +
  6 models (CommunityElection, ElectionCandidacy, ElectionBallot,
  SheriffCommission, SheriffAction, ElectionChallenge). Sheriff = USER +
  commission row — never a role. NOTE: misordered `20260101*` migration
  names break `migrate dev` shadow replay (pre-existing); new migrations
  use `migrate diff` + `db execute` + `migrate resolve --applied`.
- **`modules/governance/`** — GovernanceService exposes the authority
  primitives (`activeCommissions`, `commissionCovers`,
  `assertSheriffTarget` — self/staff/diplomat/jurisdiction guards,
  `resolveUserJurisdiction`, `resolveCaseJurisdiction`) + read-only
  `GET /api/v1/governance/sheriff/mine`. No write surfaces yet.
- **Verified** — 192/192 api tests (170 baseline + 22 governance specs),
  api+admin tsc clean, live route mapped + auth-gated.

## Governance — Phase 1: elections core + jurisdiction engine

- **`ElectionsService`** — schedule (geo node validated server-side:
  area/locality must belong to country; LOCALITY inherits its real
  chain), public list/get (tallies hidden until freeze; `viewer`
  hasVoted/myCandidacy flags), nominate (self-nomination → ACCEPTED),
  withdraw, vote (P2002→409; ballot secrecy — audits never log choice),
  challenge (voters-only, TALLYING-only, single-open → CHALLENGED).
- **Eligibility** — ACTIVE + account age ≥ `governance.minAccountAgeDays`
  (PlatformConfig, default 30) + no ALL_WRITE + residency inside node via
  `nodeCovers` (descendant-aware ADMIN_AREA containment — `parentId`
  BFS); candidates additionally must be USER-role + hold no commission.
- **`certify`** — snapshot↔live-recount drift check (`certify_blocked`
  audit on tamper), top-seats winners (votes desc, earliest-candidacy
  tie-break), `SheriffCommission` mint (`governance.sheriffTermDays`,
  default 90). `appoint` = audited bootstrap (electionId null, USER-only,
  no same-node overlap). suspend/revoke/decide-challenge + oversight
  lists — all `@Roles(...ELECTORAL)`.
- **`GovernanceSweepService`** — 30s tick, status-guarded updateMany
  (idempotent): SCHEDULED→NOMINATIONS→VOTING→TALLYING (+auto-CANCELLED
  when no accepted candidacies), tally freeze, commission term expiry;
  audit + GOVERNANCE notifications to geo followers (capped 500) and
  electoral admins.
- **Schema** — `TargetType.ELECTION` added (migration
  `20270104130000_target_type_election`) for notification deep links.
- **Live verified end-to-end** — schedule→sweep→nominate→vote
  (dup→409)→sweep froze tally→certify minted 90-day COUNTRY commission;
  `sheriff/mine` = isSheriff:true. Boundary checks: ELECTORAL_ADMIN gets
  403 on /admin/users + /moderation/cases; sheriff (USER) gets 403 on
  electoral routes. Dev: larryt holds the NG commission;
  `governance.minAccountAgeDays` set to 0 for dev.
- **232/232 tests** (192 + 40 governance specs), api tsc clean.

## Governance — PROMPT 02: Civic Charter (civic_charter)
- **Schema + migration** `20270104140000_civic_charter`: `CharterVersion`
  (version, title, body, articles JsonB, effectiveAt/publishedAt,
  changeNote, authorizedBy; status DRAFT/PUBLISHED/SUPERSEDED),
  `CharterAmendment` (member-proposed vs a base version; approval mints
  `createdVersion`), `GovernancePolicy` (dotted machine key ↔ `articleRef`,
  ACTIVE/RETIRED), `ModerationAction.charterVersionId` + `policyKeys[]`.
- **`CharterService`** — draft → publish (immutable once published; publish
  supersedes prior atomically), amendments propose/withdraw/decide,
  policy register/retire/lookup; audits under targetType `CHARTER`.
- **Endpoints** — public `/v1/governance/charter` current + versions +
  `versions/:v` (drafts hidden) + `policies`; member `amendments`
  propose/mine/withdraw; admin `governance/admin/charter/*` + `policies`
  are **PLATFORM-gated** (constitutional tier — not ELECTORAL, separation
  of powers). New `GET admin/charter/versions/:id` returns drafts.
- **Moderation link** — `takeAction` auto-stamps `charterVersionId` (the
  charter in force at decision time) + accepts `policyKeys`; Phase 2
  sheriff actions will assert provision keys.
- **Seed** — `npm run seed:charter` → v1.0 "The Civic Charter of Our
  Intel", 16 articles (I–XVI) + 9 active policies.
- **Frontend** — web `/charter` (ScreenStub: version banner + status
  badge, two-column article TOC, per-article sections, change history,
  member "Propose amendment" modal; rail nav entry added). Admin
  `/charter` (PLATFORM): versions table + draft create/edit + publish,
  amendment queue + decide modal, policy registry register/retire.
- **Verified live** — v1 PUBLISHED via API (16 articles); propose→WITHDRAWN,
  propose→REJECTED (double-decide → 409); PATCH published → 409;
  electoral → 403 on charter admin. 246/246 tests; api/web/admin tsc clean.

## Governance — PROMPT 03: centralized RBAC + authority boundaries
- **`governance.policy.ts`** — the permission catalog (single source):
  `governance.read`/`election.participate` (everyone), `election.manage` +
  `commission.manage` + `oversight.view` + `appeal.review` +
  `admin.override` (ELECTORAL ∪ PLATFORM; MODERATION holds only
  appeal.review + admin.override), `sheriff.moderate` — commission-derived
  ONLY, no role grants it. `SHERIFF_REQUIRED_POLICIES` names the 5 charter
  provisions sheriff authority rests on.
- **`GovernanceService`** — `assertSheriffTargetable` = the action-time
  pipeline: commission liveness → charter-policy gate (missing/inactive
  provisions fail closed) → no-self → USER-only → no diplomats → target
  holds no active commission (sheriffs can't try sheriffs) → nodeCovers
  jurisdiction → conflict-of-interest (sheriff didn't file the case).
  Helpers: `assertCommissionActive`, `requireActivePolicies`,
  `assertNoConflict`, `permissionsFor`. `sheriff/mine` now returns the
  caller's resolved permission set.
- **`AdminService.setUserRole`** — added service-level PLATFORM guard:
  ELECTORAL_ADMIN (or any non-PLATFORM) can never assign roles, closing
  the rank-check gap that would've let electoral mint MODERATOR-tier.
- **Tests** — 297/297: policy matrix per role combo, RolesGuard endpoint
  matrix (USER→staff surfaces, ELECTORAL→all non-ELECTORAL sets, SUPER
  bypass), setUserRole escalation, full sheriff pipeline (status beats
  window, policy gate, active-sheriff target, COI).
- **Live verified** — sheriff resolves [read, participate,
  sheriff.moderate]; electoral resolves the full manage/oversight set.

## Governance — PROMPT 04: JurisdictionService (jurisdiction engine)
- **`jurisdiction.service.ts`** — canonical geo resolution on existing
  models (no parallel geography): resolveReport (stored cols + landmark
  fold via landmark→locality/area), resolveComment (→parent report),
  resolveIncident (caps at ADMIN_AREA — PostGIS `incident_locations`
  pins never selected: privacy boundary), resolveUser (homeLocality
  chain → verified-country fallback when only countryId exists).
- **`snapshot(targetType,targetId)`** — audit-grade: full chain + smallest
  applicable node + resolvedVia (stored/parent_report/home_locality/
  country_fallback/unresolved) + missing links + timestamp.
- **`applicableCommissions(geo)`** — ACTIVE+in-window commissions covering
  the geo, smallest-first (LOCALITY<ADMIN_AREA<COUNTRY); ancestor walk
  (`ancestorAreaIds`, bounded 20) decides area→descendant coverage;
  first = primary handler, rest = escalations.
- **`overlappingCommissions(node)`** — both-directions subtree/ancestor
  overlap detection for co-held turf. **`routeCase(caseId)`** — resolves,
  routes to primary + escalations; cross-jurisdiction → unrouted +
  snapshot attached.
- **Spoof-proof**: no client hints exist — chains rebuilt from stored rows.
  Wider-commission COI bypass is impossible: assertSheriffTargetable's
  invariants are user-keyed, not node-keyed.
- **316/316 tests** (19 new jurisdiction specs covering containment,
  landmarks, missing data, overlap, routing), api tsc clean.
