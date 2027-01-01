# Civic Reputation & Recognition Economy — Architecture Audit

Date: 2027-02-01 · Status: **plan only — no implementation**
Scope: `apps/api` (NestJS + Prisma/Postgres), `apps/web`, `apps/admin`.
Method: full codebase inspection; every integration point below names the
real file/model — nothing is invented.

---

## 1. Current architecture map — what already exists

The codebase already contains a **dormant reputation substrate** built in an
early prompt. This is the single most important finding: the economy does
not start from zero.

### 1a. Existing reputation substrate (live but latent)

| Asset | Location | State |
|---|---|---|
| `ReputationEvent` model | `database/schema.prisma:1785` | Append-only ledger: `userId`, `kind`, `subjectType/Id`, signed `weight`, `note`. Indexed `[userId,kind]`, `[subjectType,subjectId]` |
| `ReputationEventKind` enum | `schema.prisma:359` | `ORIGINAL_REPORT`, `EVIDENCE_CONTRIBUTION`, `CORROBORATED_REPORT`, `VERIFIED_CONTRIBUTION`, `CORRECTION`, `MODERATION_ACTION` |
| `recordReputation()` helper | `apps/api/src/common/reputation.ts` | Tx-aware ledger writer — **already called from 5 modules** |
| `ReputationService` | `modules/reputation/reputation.service.ts` | Read-only: `breakdown()` (groupBy kind), `recent()` — "deliberately NOT a public popularity score" |
| `ReputationController` | `modules/reputation/reputation.controller.ts` | `GET /reputation/me`, `GET /reputation/me/recent` |
| `UserProfile.trustScore` | `schema.prisma:571` | `Int @default(0)` — **reserved field, never computed today** |
| `ReputationModule` | registered in `app.module.ts` | Container exists — extend, don't create |

### 1b. Ledger emission sites (already wired)

| Site | File | Event written |
|---|---|---|
| Report submit | `intel.service.ts:136,324` | `ORIGINAL_REPORT` |
| Report correction | `intel.service.ts:358,503` | `CORRECTION` |
| Evidence attach | `evidence.service.ts:98` | `EVIDENCE_CONTRIBUTION` |
| Corroboration | `interactions.service.ts:321` | `CORROBORATED_REPORT` |
| Verification decision | `verification.service.ts:136-150` | `CORROBORATED_REPORT` (w2) + `VERIFIED_CONTRIBUTION` for the verifier |
| Moderation action | `moderation.service.ts` | `MODERATION_ACTION` |

### 1c. Report validation lifecycle

`IntelReport.verificationStatus`:
`UNVERIFIED → CORROBORATED → VERIFIED | DISPUTED | FALSE_OR_RETRACTED`.
Driven by `VerificationReview` queue + `verification.service.ts` decisions.
Content rejection is soft-delete (`deletedAt`/`deletedBy`/`deletionReason`)
or moderation `CONTENT_REMOVAL`. `incidentStatus` is a separate dimension.

### 1d. Identity & profile surface

`User` (handle, role, status) + `UserProfile` (displayName, bio, avatar,
homeLocality, countryId, `residencyLevel` UNDECLARED/CITIZEN/DIPLOMAT,
`isVerified`, `trustScore`, follower/report counters). Public profile
page: `/u/[handle]` — already renders live `SheriffBadge` chips.

### 1e. Geography hierarchy

`Country → AdministrativeArea (self-parenting tree) → Locality → Landmark`.
Jurisdiction resolution: `JurisdictionService.snapshot()` +
`ancestorAreaIds` walk. Geo-scoping pattern is established everywhere.

### 1f. Community governance (strictly separate per doctrine)

Sheriff commissions (`SheriffCommission`), elections (`CommunityElection`),
commissions are per-user records — **sheriffs keep `role: USER`**.
Role sets live in `staff-roles.ts`; governance permissions in
`governance.policy.ts`. Reputation must NEVER gate any of these.

### 1g. Moderation & restrictions

`ModerationCase`, `ModerationAction`, `UserRestriction`,
`CommunityRestriction` — enforced by `assertNotRestricted`. Appeals with
independence rules. These generate `MODERATION_ACTION` ledger rows today.

### 1h. Event/outbox infrastructure

`OutboxEvent` (`aggregateType`/`eventType`/payload/`attempts`/
`processedAt`) → `OutboxRelayService` dispatch →
`NotificationDispatchService` (prefs/quiet-hours/dedupe).
Live aggregate types: `INTEL_REPORT`, `INCIDENT`, `CONTENT_REPORT`,
`USER`, `GOVERNANCE`, `BRIEFING`. Reputation will add `REPUTATION`.
`NotificationKind` enum needs a `REPUTATION` value.

### 1i. Frontend surfaces

Shell rail (`web-shell.tsx`: primary + secondary nav), `/u/[handle]`
profile (badge chip pattern established via `SheriffBadge`),
`/community` governance page, `/missions` page (`CommunityMission` model
exists — geo-scoped community goals = cultural-programme substrate),
`/trends`, `/preferences`.

### 1j. Admin

`apps/admin` panel — role-gated shell (pathname NAV sets, P18), users
management (role grants/status), governance command surface,
`/admin/users`, `/admin/appeals`, `/admin/config` (PlatformConfig upserts,
audited). Analytics module exists (`modules/analytics`).

---

## 2. Doctrine mapping — six distinct concepts, never conflated

| Concept | Nature | Home | Source of truth |
|---|---|---|---|
| **A. Intel Points** | Accumulated contribution rewards — spendable-feeling but non-transferable | `ReputationAccount.points` (cached) + `reputation_events` (truth) | Derived from ledger weights; rebuild-able |
| **B. Trust Score** | Reliability — accuracy ratio of contributions over time | `UserProfile.trustScore` (existing dormant field, 0-100 scale) | Verification outcomes + corrections + moderation events |
| **C. Civic Rank** | Achievement classification tier | `ReputationAccount.rankId` + `CivicRank` config rows | Points AND trust AND tenure criteria — configured, not hardcoded |
| **D. Leaderboard Position** | Time-windowed competitive placement | `LeaderboardEntry` snapshots (7d/30d windows per geo scope) | Point deltas within the window, geo-scoped |
| **E. Badges** | Earned distinctions with lifecycle | `Badge` definition + `UserBadge` grant | Specific criteria; grant/revoke audited; expiry possible |
| **F. Historical Recognition** | Immutable record of past holdings | `RecognitionRecord` (append-only) | Snapshots written on every transition — rank gained/lost, badge granted/revoked/expired, leaderboard placement |

**Hard separation rule** (mirrors the sheriff doctrine): reputation objects
confer *recognition only*. No `ReputationEvent`/rank/badge may appear in
`hasGovernancePermission`, `assertSheriffTargetable`, role sets, or any
authorization path. A `security spec` will assert the zero-dependency
invariant — the audit pipeline already proved this pattern works.

---

## 3. Proposed module boundaries

Extend `ReputationModule` (exists) — **do not** create a parallel module:

```
modules/reputation/
  reputation.module.ts            — extend providers/exports
  reputation.controller.ts        — extend: public + self reads
  reputation.service.ts           — existing reads (keep)
  points.service.ts               — ledger → balance + quality evaluation
  trust.service.ts                — reliability computation
  rank.service.ts                 — tier evaluation vs config
  badge.service.ts                — definition + grant/revoke lifecycle
  recognition.service.ts          — immutable history records
  leaderboard.service.ts          — windowed snapshots + queries
  reputation-engine.service.ts    — orchestrates recompute on new events
  reputation-sweep.service.ts     — interval: windows, expiries, snapshots
  reputation-admin.controller.ts  — config + analytics + manual actions
```

Why one module: the substrate is already there; all six concepts share
the same ledger and the same fraud gates. Splitting across modules would
only duplicate the event plumbing.

**Do NOT put**: any of this in `governance/` or `admin/` — the module is
standalone civic recognition, joined to the platform only through the
ledger, outbox notifications, and profile reads.

---

## 4. Database model plan

New models (all new — zero changes to existing tables except one enum
value + one relation):

```prisma
/// B — Civic rank definitions (admin-configured tiers).
model CivicRank {
  id          String  @id @default(uuid())
  key         String  @unique            // 'observer','correspondent','chronicler',…
  name        String
  position    Int                        // ordinal — higher = senior tier
  criteria    Json                       // {minPoints,minTrust,minAccountDays,minVerified}
  icon        String?
  active      Boolean @default(true)
}

/// Per-user computed reputation state — the derived cache, never truth.
model ReputationAccount {
  userId          String   @id
  points          Int      @default(0)         // A — lifetime accrued
  pointsAvailable Int      @default(0)         // reserved for future sinks
  trustScore      Int      @default(0)         // B — mirrors profile.trustScore
  rankId          String?                      // C — current classification
  rankSince       DateTime?
  lastEvaluatedAt DateTime?
  version         Int      @default(0)         // optimistic-concurrency for recompute
  user  User @relation(...); rank CivicRank? @relation(...)
}

/// D — Windowed leaderboard snapshots (computed, replaceable).
model LeaderboardEntry {
  id        String   @id
  window    String                    // '7d' | '30d' | 'all'
  scopeKey  String                    // 'global' | 'country:<id>' | 'area:<id>' | 'locality:<id>'
  userId    String
  points    Int                       // delta within window
  position  Int
  computedAt DateTime
  @@unique([window, scopeKey, userId])
  @@index([window, scopeKey, position])
}

/// E — Badge definitions + grants.
model Badge {
  id        String  @id
  key       String  @unique            // 'first-verified','century-club',…
  name      String
  description String
  icon      String
  kind      BadgeKind                  // EARNED | TITLE | SPECIAL
  criteria  Json?                      // machine-evaluable spec
  uniquePerGeo Boolean @default(false) // title badges (one holder per scope)
  active    Boolean @default(true)
}
enum BadgeKind { EARNED TITLE SPECIAL }

model UserBadge {
  id        String    @id
  badgeId   String
  userId    String
  scopeKey  String?                    // for geo-unique titles
  grantedBy String?                    // null = engine
  grantReason String
  expiresAt DateTime?
  revokedAt DateTime?
  revokedBy String?
  revokeReason String?
  @@unique([badgeId, userId, scopeKey])
  @@index([userId, revokedAt])
}

/// F — Immutable recognition history. Append-only, never updated.
model RecognitionRecord {
  id        String   @id
  userId    String
  kind      RecognitionKind            // RANK_HELD | BADGE_HELD | LEADERBOARD_PLACED
  refType   String                     // 'civic_rank'|'badge'|'leaderboard'
  refId     String
  label     String                     // human-readable snapshot ('Chronicler (tier 3)')
  scopeKey  String?
  startedAt DateTime
  endedAt   DateTime?                  // null while current
  metadata  Json?
  @@index([userId, kind])
  @@index([refType, refId])
}
enum RecognitionKind { RANK_HELD BADGE_HELD LEADERBOARD_PLACED }

/// Points evaluation config — versioned, admin-editable.
model ReputationRule {
  key        String  @id               // 'points.ORIGINAL_REPORT', 'trust.verified_rate.window', …
  value      Json
  updatedById String?
  updatedAt   DateTime @updatedAt
}
```

Schema changes to existing models: **one enum value**
(`NotificationKind.REPUTATION`) and the `User`/`UserProfile` back-relations.
Nothing else is touched — the doctrine's "preserve existing" holds.

## 5. Event integration plan

**Ledger ingestion — extend, don't replace.** `recordReputation` already
fires at every contribution moment. Additions needed:

| New emission | Site | Kind |
|---|---|---|
| Report removed/false | moderation `takeAction` CONTENT_REMOVAL + verification `FALSE_OR_RETRACTED` | `MODERATION_ACTION` (negative weight) — enum sufficient |
| Appeal outcome | `decideAppeal` OVERTURNED | restore-adjustment row |
| Election participation? | vote/candidacy — **deliberately excluded**: civic duty ≠ farmable points |

**Engine trigger**: `ReputationEngineService` recomputes the account in the
same transaction when the ledger row lands (write-path synchronous for
A/C/E), while heavy windowed work (D, expiry sweeps) rides the interval.

**Recognition notifications**: engine emits `REPUTATION/*` outbox events
(`reputation.rank_achieved`, `reputation.badge_awarded`,
`reputation.leaderboard_placed`) → new `onReputation` handler in
`OutboxRelayService` → `NotificationDispatchService` (prefs/dedupe
inherited free — the governance conversion proved the pattern).
Payloads carry `targetType: 'USER'`; recipients = the recognized user
(+ followers audience optional for rank announcements).

**Dedupe**: `dedupeKey` = `rep:{kind}:{refId}:{userId}` — recognition
notifications are once-ever per grant.

## 6. Point calculation architecture

Two-layer design — the audit doctrine applied to scoring:

1. **Raw ledger** (`reputation_events`, existing) — append-only facts,
   `weight` hints. Immutable, recomputable.
2. **Evaluated points** — `ReputationEngine.evaluate(userId)`:
   ```
   points = Σ(weight_of(kind) × quality_multiplier(subject))
   ```
   where `points.<kind>` base values come from `ReputationRule` config
   (defaults: ORIGINAL_REPORT 10, EVIDENCE 5, CORROBORATED 15,
   VERIFIED_CONTRIBUTION 20, CORRECTION -8, MODERATION_ACTION per kind)
   and `quality_multiplier` derives from the subject's terminal state:
   verified report ×1.5, disputed ×0.5, removed/false ×0 (plus the
   negative event). **Quality evaluation is terminal-state-aware — a
   report counts once its verification story ends, not on submission.**
3. **Write discipline**: recompute is incremental-by-subject — a new
   event adjusts the affected subject's contribution, not the whole
   ledger. `version` field + `updateMany where version` guards
   concurrent recomputes (the sweep's status-guard pattern).
4. **Trust Score** (B) — separate computation, NOT points:
   `trustScore = f(verified_rate, correction_rate, moderation_rate,
   account_age_weight)` over a rolling 90-day window, 0–100. Stored on
   `ReputationAccount.trustScore` AND mirrored to the existing
   `UserProfile.trustScore` (the field's original intent — activate it).
5. **Anti-gaming invariant**: self-interactions never score (existing
   corroboration dedupe covers most), moderation-negative events
   outweigh positives asymmetrically (one false report can erase many
   verified ones — configurable `trust.penalty_multiplier`).

## 7. Leaderboard architecture

- **Windows**: rolling 7d / 30d + all-time. `ReputationSweepService`
  (30s–5min tick, same single-flight pattern) recomputes entries per
  (window × scope).
- **Scopes**: `global` + per-geo (`country:<id>`, `area:<id>`,
  `locality:<id>`) — reuse `JurisdictionService` ancestor walk for
  geo-membership (a user's score appears in every containing scope).
- **Window points**: sum of ledger-derived point deltas in window —
  NOT cumulative balance (a veteran can't coast on history).
- **Snapshot**: `LeaderboardEntry` rows upserted per recompute;
  `position` assigned by `ORDER BY points DESC` window function or
  app-side rank on ≤N rows. Entries for position ≤ top-K persist;
  placements mint `RecognitionRecord` + outbox notification on entry.
- **Fairness**: accounts < minAccountAge or with active
  `MODERATION_ACTION` penalties in-window are excluded (anti-brag-rights
  for bad actors — the "avoid metrics that incentivize bad behaviour"
  principle from the sheriff transparency work).
- **Query**: `GET /reputation/leaderboard?window=30d&country=<id>` —
  snapshot read, position + delta + user mini.

## 8. Badge lifecycle architecture

```
definition (Badge, admin or seeded)
  → criterion evaluated by engine on trigger events
  → grant: UserBadge + RecognitionRecord(BADGE_HELD) + audit + notify
  → held (active, possibly expiring)
  → revoke (admin/manual or criteria-loss) | expire (expiresAt sweep)
  → terminal: RecognitionRecord.endedAt stamped — history preserved
```

- **Kinds**: `EARNED` (any count — first verified report, 100 verified,
  streaks), `TITLE` (geo-unique — "Lagos Correspondent"; on revoke the
  title frees and a vacancy emits), `SPECIAL` (admin-granted honours —
  no criteria).
- **Sheriff badges are NOT in this system** — `SheriffBadge`/`badge`
  derivation stays in governance; the two namespaces never touch.
- **Revocation**: criteria-loss revocation is engine-automatic (badge
  requires ACTIVE standing); admin revocation always audited +
  `governance`-style audit rows (`reputation.badge_revoked`).
- **Current + historical holders**: `UserBadge` (live) +
  `RecognitionRecord` (forever) — satisfies "current and historical
  badge holders" literally.

## 9. Fraud prevention architecture

| Vector | Defence |
|---|---|
| Self-corroboration rings | Corroboration already requires distinct users + dedupe; engine excludes same-IP/device cohorts (existing `UserSession.deviceId` signal) |
| Submission spam | `assertNotRestricted` caps exist; per-user daily points ceiling (`points.daily_cap` rule); diminishing returns after N submissions/day |
| Verification farming | Verifier credit requires non-author + VERIFIED verdict; verifier is staff (role-gated) — users can't self-award |
| Sockpuppet corroboration | Ring detection: flag accounts whose >60% of ledger comes from one counterparty (sweep heuristic → `reputation.fraud_flagged` audit + hold points) |
| Rank/badge exploitation | Criteria require `trustScore` floors — points alone can't buy rank |
| Appeal-driven gaming | Points on removed content stay zeroed; OVERTURNED appeals restore via adjustment row, not ledger rewrite |
| Leaderboard sniping | Window deltas + min-participation floor; fraud-flagged accounts excluded pending review |

All flags write `reputation.*` audit rows — admin reviewable, never
silent. Fraud hold = points frozen, account still functional.

## 10. API inventory

**Member/public** (`/api/v1/reputation`):
- `GET /me` — balance, trust, rank, badges, history (exists — extend)
- `GET /me/ledger` — event history (exists as `/me/recent` — keep)
- `GET /users/:id` — public recognition profile (rank, badges, trust band — never raw ledger)
- `GET /leaderboard?window&countryId&adminAreaId&localityId` — snapshot
- `GET /ranks` — published tier definitions
- `GET /badges` — published badge catalogue + current holders per badge
- `GET /badges/:key/holders` — current + historical (RecognitionRecord)

**Admin** (`/api/v1/admin/reputation`, PLATFORM or new `REPUTATION` role set? → use PLATFORM ∪ TRUST_SAFETY for fraud tools; config is PLATFORM):
- `GET /analytics` — distribution, fraud flags, economy health
- `PUT /rules/:key` — point/trust config (audited)
- `POST /badges`, `PATCH /badges/:id` — catalogue management
- `POST /users/:id/badges` — special grants (audited)
- `POST /users/:id/badges/:badgeId/revoke` — revocations (audited)
- `GET /fraud` — flagged accounts queue
- `POST /fraud/:userId/resolve` — clear or confirm hold
- `POST /users/:id/recompute` — force re-evaluation

## 11. Frontend component inventory

- `ReputationChip` — rank badge next to handle (feed cards, comments,
  `/u/[handle]` header) — same component family as `SheriffBadge`,
  visually distinct (not a shield — civic laurel/star treatment)
- `/u/[handle]` additions — rank card, badge shelf, trust band display,
  recognition timeline (historical titles)
- `/profile` additions — own points balance, trust, next-rank progress
- `/community` additions — jurisdiction leaderboard + local badge holders
- `/leaderboard` page — global/geo-filtered standings
- `/badges` page — catalogue + holders
- Nav: secondary rail gains `Recognition` (or fold into Community)
- Notifications: `REPUTATION` kind renders in `/notifications`

## 12. Admin functionality inventory

- `/admin/reputation` section — analytics dashboard, rule config,
  badge catalogue manager, fraud queue, manual grant/revoke, recompute
- Role gating: config PLATFORM; fraud TRUST_SAFETY ∪ PLATFORM; read
  STAFF_READ — all route-protected like P18's pathname gating

## 13. Migration strategy

- **One additive migration**: new tables + `NotificationKind.REPUTATION`
  + back-relations. Zero destructive changes.
- **Backfill**: `ReputationEngine` backfill job — replay
  `reputation_events` into `ReputationAccount` (dev has ~N events;
  replay is bounded and idempotent via `version` guard).
- **Rollout**: reuse the governance gate pattern — `REPUTATION_ENABLED`
  env flag (404 when off) + `reputation.pilot` PlatformConfig if
  geographic piloting is wanted.
- **Rollback**: flag off = surface gone; tables remain (additive).

## 14. Test strategy

- **Unit**: point evaluation matrix (each kind × each terminal state),
  trust formula edges (0 events, all-negative, recovery), rank criteria
  boundaries, badge grant/revoke/expire, leaderboard windowing,
  recognition append-only invariant (no update/delete path exists),
  fraud-ring detection.
- **Separation spec** (mirror security-audit.spec.ts): reputation data
  never enters `hasGovernancePermission`, `RolesGuard` sets,
  `assertSheriffTargetable`, or any `@Roles` requirement — assert the
  imports/call-graph directly.
- **Idempotency**: double-fire events → `version`-guarded single
  recompute; replay-safe ledger replay.
- **Live matrix**: anon/USER/staff on member + admin routes.

## 15. Deployment strategy

Flagged (`REPUTATION_ENABLED`, off in prod default) → migrate → backfill →
enable → monitor via a reputation section on the monitoring endpoint or
dedicated analytics → unflag. Same doctrine as governance P21.

## 16. Conflicts & smallest-safe-integration findings

| # | Finding | Resolution |
|---|---|---|
| 1 | `UserProfile.trustScore` exists but uncomputed | Activate it as the mirror field — no schema change, honour original intent |
| 2 | `ReputationEvent.weight` hints already carry signs | Engine treats ledger `weight` as *evidence*, rules apply the real math — don't change write sites |
| 3 | `ReputationService` deliberately avoids public scores | Keep `/reputation/me` raw; public surfaces read the *evaluated* models — no contract break |
| 4 | `CommunityMission` already does geo goals | Milestones/cultural programmes EXTEND missions — badges earned via mission completion reference `missionId` in grant metadata |
| 5 | `SheriffBadge` name overlap | Reputation badges use different component + `Badge`/`UserBadge` tables — zero collision |
| 6 | Existing `role: USER` sheriffs | Sheriffs earn reputation like any member; rank confers zero commission authority (doctrine) |
| 7 | Outbox relay handler registry | Add `onReputation` — same forwardRef-free pattern (Reputation doesn't depend on Jurisdiction) |
| 8 | Two scoring truths risk | `ReputationAccount` is *derived cache*; ledger is truth; `recompute` endpoint + sweep reconciles drift |

## 17. Implementation sequence — proposed prompt split

> **Status**: **P02 shipped** (migration 41 `20270201220000_civic_reputation_foundation`
> — `CivicContribution`, `IntelPointTransaction`, `ReputationAccount`,
> `CivicRank`, `ReputationRule`, `NotificationKind.REPUTATION`; ledger
> engine in `common/ledger.ts` wired at the report/evidence/interactions/
> verification/moderation sites; reads at `/reputation/me/account`,
> `/me/contributions`, `/me/transactions`; reversal verified live:
> VERIFIED→FALSE_OR_RETRACTED voids contributions + posts compensating
> REVERSAL rows). `Badge`/`LeaderboardEntry`/`RecognitionRecord` tables
> land with their feature prompts, not ahead of them.
>
> **P03 shipped** (migration 42 `20270202000000_reputation_rules_flags` —
> quality lifecycle + `ReputationFlag` review queue). `common/ledger.ts`
> is now the v2 points engine: flat prices per configurable rule
> (`reputation_rules` rows override defaults per type/per country,
> effectivity-windowed, `enabled:false` = off), quality as eligibility
> gate not multiplier, `maxPerSource`/`dailyLimitPerUser` caps, milestone-
> once keys, flag-don't-punish signals (rate spike, reciprocal validation,
> source-cap trips). `RewardsService` is the central facade — rules CRUD,
> flag resolution and ADMIN_CORRECTION entries are all audited; admin
> surface at `/admin/reputation/*`. Prompt defaults priced live: 5/15/20/
> 5/8/3, mission configurable 10–30.
>
> **P04 shipped** (migration 43 `20270202010000_trust_engine` —
> `TrustAssessment` snapshots + account `trustLabel`/`trustProvisional`
> mirror). `common/trust.ts` is the versioned scoring model (v1):
> decayed-evidence rates shrunk toward a 50-prior by
> obs/(obs+k) confidence, `score=NULL` for unknown (≠ poor), incident
> caps (single -15 / joint -30), reciprocal-flag dampening, fabrication-
> only negatives (rejected reports are neutral), configurable label
> bands via `trust:model` rule. `TrustService` gathers evidence from the
> ledgers (never points), persists assessments hourly-fresh, and serves
> `GET /reputation/me/trust` explainability (factors + provisional +
> APPEAL review path). `leaderboardEligible` rides the assessment for
> P05 consumers. No authority writes — spec-pinned by absent delegates.
>
> **P05 shipped** (migration 44 `20270202020000_civic_ranks` +
> 45 `…_rank_holding_column_consistency` — `RankHolding` immutable
> history, `CivicRank` visual/config columns). `RanksService` evaluates
> multi-criteria eligibility (points + qualifying reports + validated
> count + trust label + account age + type diversity + corroborations +
> corrections — never points alone), promotes on `GET /reputation/me/
> rank` read: ACTIVE `RankHolding` (criteria `version` + `satisfied`
> check snapshot) + supersede prior + account mirror + outbox
> `reputation.rank_awarded` → REPUTATION notification. Holdings are
> permanent: promotion supersedes, documented review revokes
> (`revokedBy`+`revokeReason`, fallback to next ACTIVE), inactivity
> never erases. Six ranks seeded (witness→legacy). Admin surface:
> `GET/POST /admin/reputation/ranks`, `PUT /ranks/:key` (bump version),
> `GET /ranks/:key/{impact,preview}`, `POST /holdings/:id/revoke` —
> all audited; edits never rewrite earned holdings.
>
> **P06 shipped** (migration 46 `20270203000000_achievement_badges` —
> `Badge` (8 categories, per-status artwork variants, criteria, issuing
> authority, jurisdiction, unique-title, seasonal window, expiry days,
> revealRevoked) + `BadgeAward` immutable history (ACTIVE/HISTORICAL/
> EXPIRED/REVOKED)). `BadgesService` shares the standing criteria
> vocabulary via `common/standing.ts` (extracted from ranks — ranks and
> badges now speak identical criteria). Criteria badges auto-award on
> `GET /reputation/me/badges`; criteria-null titles award only via
> audited manual grant (reason required, self-award forbidden). Title
> awards supersede the previous holder to HISTORICAL — never
> overwritten, dates stay visible on `GET /reputation/badges/:key/
> holders`. Revocations store a private reason (public wall hides
> revoked awards unless the badge opts into `revealRevoked`). Awards
> emit `reputation.badge_awarded` → REPUTATION notification. Admin
> surface: badges CRUD + award + preview + awards history + revoke +
> expire sweep — all audited.
>
> **P07 shipped** (migration 47 `20270204000000_civic_leaderboards` —
> `LeaderboardEntry` snapshots + `LeaderboardRun` journal; account
> `leaderboardOptOut`/`leaderboardIdentity` prefs). `LeaderboardsService`
> computes versioned (`v1`) boards over contribution jurisdiction
> snapshots — membership is server-derived, never client geo input.
> Scopes GLOBAL/COUNTRY/ADMIN_AREA/LOCALITY × periods DAILY→ALL_TIME ×
> 7 categories (OVERALL, MOST_VALIDATED, TOP_VALIDATORS,
> COMMUNITY_IMPACT, RISING, MONTHLY_CHAMPIONS, ALL_TIME). Ranking =
> windowed qualifying points (quality-weighted ×1.5) — never raw
> volume; integrity gate excludes `leaderboardEligible=false`; opt-out
> excluded at compute AND read. Tie-breakers configurable via
> `leaderboard:algorithm` rule (qualifying → earliest → handle).
> Reads serve snapshots; open windows lazily refresh after 15min;
> closed windows are final — `snapshotAt` advertises freshness.
> Identity masking: HANDLE | ALIAS (displayName) | ANONYMOUS — boards
> never carry coordinates/reports. Routes: `GET /reputation/
> leaderboards/:category` (paginated), `…/me` position, prefs
> GET/PUT; admin compute + runs journal.
>
> **P08 shipped** (migration 48 `20270205000000_champion_titles` —
> `DistinctionTitle` + `ChampionTerm`, `@@unique(titleId, scope,
> scopeId, periodStart)` = one champion per jurisdiction per window).
> `ChampionsService` selects the top *period* contributor per
> jurisdiction — windowed qualifying points + qualifying/validated
> floors + trust threshold + integrity/opt-out gates (never lifetime).
> Terms keep holder, denormalized jurisdiction labels, period/term
> dates, ranking snapshot, qualification evidence, award event,
> titleVersion — completed periods are never silently rewritten.
> Lifecycle UPCOMING→ACTIVE→COMPLETED→HISTORICAL (+REVOKED with
> private reason); new ACTIVE term closes the prior COMPLETED to
> HISTORICAL — former holders permanently visible. Manual grant is
> audited + reason-required, self-award forbidden, backdating marked.
> Scopes LOCALITY/ADMIN_AREA/COUNTRY validated against real geography;
> GLOBAL rejected. Public board = current + previous per jurisdiction;
> `/reputation/me/championships` is the permanent personal record.
> `/champions` web page ships cascading geo pickers + champion wall.
> Titles confer recognition only — no authority writes anywhere.
>
> **P09 shipped** (migration 49 `20270206000000_civic_identity` —
> `ReputationAccount` identity display prefs + `CivicRank.benefits`
> JSON). `CivicIdentityService` composes the full portrait: rank +
> rank history, points, trust, standing stats, badge shelf, active +
> historical distinctions, per-board positions, achievement timeline
> (FIRST_CONTRIBUTION/RANK/BADGE/CHAMPION) and recognition benefits.
> Display prefs shape only the public DTO — internal integrity/audit
> reads always see the full record; hidden badge keys are clamped to
> owned awards; `selectedFrame` must be unlocked by rank benefits.
> Benefits are cosmetic flags (emblem, frame, featured/spotlight
> eligibility, showcase/portfolio/archive, dynamic championPlacement)
> — spec-pinned to a fixed key set, no authority fields. Routes:
> `GET /reputation/identity/me`, `PUT /reputation/me/identity-prefs`,
> `GET /users/:handle/civic` (extends the profile — same
> visibility/block rules). Web: shared `CivicIdentity` card on
> `/profile` (owner prefs editor + frame picker) and `/u/[handle]`
> (public, pref-shaped); rank emblem chip rides the hero.

> **P10 shipped** (no schema change). `DashboardService` composes the
> member's working view: rank + trust + points, next-rank progress with
> per-criterion `nextSteps` guidance (informative, never volume-baiting),
> latest local/national/global board positions, validation performance,
> badge shelf + available-not-earned badges with their own check
> progress, active distinctions, and an enriched chronological
> contribution history (activity, points, outcome, date, jurisdiction,
> reward explanation, reversal status — no fraud internals). `member.isNew`
> drives a newcomer onboarding state. Reward notifications ride the
> outbox: `reputation.points_earned` (milestone types per-event; routine
> types day-bucketed so the relay collapses to 1/day) and
> `reputation.leaderboard_placed` (top-3 per board per window, deduped
> per user+window). Routes: `GET /reputation/dashboard`,
> `GET /reputation/me/history`. Web: `/dashboard` page (progress hero,
> standing grid, distinctions, badge collection, history, onboarding
> empty state) + rail nav entry.

> **P11 shipped** (migration 50 `20270207000000_civic_heritage` —
> `CivicProgramme`, `ProgrammeLocalization` (ContentReview gated),
> `ProgrammeMission` (mandatory safetyNote), immutable
> `MissionCompletion`, `CommunityMilestone`, `ContributorSpotlight`).
> `HeritageService`: six seeded configurable programmes; cultural
> content served only when REVIEWED for the member's country else the
> neutral default (DRAFT/REJECTED never leak); sacred/title motifs
> refused at write time. Reading a programme evaluates missions →
> immutable completions + `heritage.mission_completed`; all missions
> done → completion badge via `awardSystem` (new engine path on
> `BadgesService`). `sweepMilestones` counts qualifying ledger rows
> (EVALUATED, awarded>0), marks achievedAt once, notifies contributors
> with per-user dedupe. Spotlights are audited editorial records with a
> required public reason. Routes: user `GET /heritage/programmes[|/:key|
> /milestones|/spotlights]`; admin `admin/reputation/heritage/*` (CRUD,
> localization review, sweep, spotlight) — all TRUST_SAFETY, all audited.
> Web: `/heritage` page (localized programme cards with progress,
> expandable missions with safety notes, milestone bars, spotlights) +
> rail nav.
>
> **P12 shipped** (migration 51 `20270208000000_civic_campaigns` —
> `Campaign` (7 types, geo-scoped, scoring/eligibility JSON,
> pointMultiplier, rankBy, badge keys, guarded status), `CampaignEntry`
> (materialized standings), `CampaignAward` (immutable winners archive,
> `@@unique(campaignId,userId)`); seeded `campaign-winner`,
> `campaign-participant`, `season-champion` badges + live
> `season-2027-01`). `CampaignsService`: guarded lifecycle
> DRAFT→SCHEDULED→ACTIVE→PAUSED/COMPLETED/CANCELLED; `sweep()` activates
> due campaigns (+ `campaign.started` to in-scope contributors) and
> finalizes ended ones — final compute → award rows + winner/participant
> badges via `awardSystem` + `campaign.awarded`/`campaign.completed`.
> Scoring counts only EVALUATED+awarded ledger events inside the window
> (severity/volume can never rank); integrity + opt-out gates reused;
> eligibility JSON gates trust/account-age/min-qualifying.
> `campaign.milestone` notifies winner-tier entrants once per campaign.
> Finished campaigns are immutable; closure is structurally once-only.
> Routes: user `GET /campaigns[|/archive|/:key]`; admin
> `admin/reputation/campaigns/*` (CRUD, transition, compute, sweep) —
> TRUST_SAFETY, audited. Web: `/campaigns` page (live/upcoming cards,
> expandable standings + winners, archive) + rail nav.
>
> **P13 shipped** (migration 52 `20270209000000_integrity_engine` —
> `IntegrityAssessment` (versioned risk rollup), `IntegrityViolation`
> (CONFIRMED→APPEALED→UPHELD/OVERTURNED, permanent record),
> `RewardHold` (HELD→RELEASED/DENIED deferred awards), `Appeal
> .integrityViolationId`, `ReputationAccount.integrityHold`, five new
> `ReputationFlagType` values). `IntegrityService`: configurable
> `integrity:scoring` rule (weights, level thresholds, detector
> thresholds); `scan()` runs six detectors over platform data —
> identical-content hashing, sustained mutual-validation pairs,
> reversal-ratio residue, campaign-window bursts, zero-award volume,
> anomalous admin corrections — producing deduped OPEN flags only.
> `assess()` rolls weighted signals + reversal residue into
> CLEAR/REVIEW/WATCH/RESTRICTED and gates `integrityHold`; while held,
> `recordContribution` defers computed awards into holds with a release
> deadline (auto-release via `sweepHolds`). `confirmViolation()` is the
> only path from signal to consequence — compensating REVERSALs (never
> edits), flag resolution, plain-language notification, trust + rank
> recompute. Appeals mint `OI-A-` refs; OVERTURNED restores points via
> compensating ADJUSTMENT and keeps every ledger row. Routes: user
> `GET /reputation/integrity/me`, `POST /reputation/integrity/appeals`;
> admin `admin/reputation/integrity/*` (signals, scan, assess, holds,
> violations, appeals, config) — MODERATION read, TRUST_SAFETY write,
> all audited. Web: `/integrity` standing page (level hero, deferred
> rewards, review decisions, appeal composer) + rail nav.
>
> **P14 shipped** — the administration console inside `apps/admin`
> (no second app). `ReputationService` gained the console read
> surface: `overview()` (accounts, IP in circulation, 30d
> contribution counts, open flags, holds, violations, appeals,
> integrity-level distribution, recent runs), `adminTransactions()`
> (paged cross-member point ledger, user/type filters),
> `analytics()` (30d point movement, contributions by type, rank
> distribution, flag/violation trends — real aggregates only),
> `audit()` (the reputation-domain slice of the shared audit log —
> `reputation.`/`integrity.`/`campaign.`/`heritage.` prefixes, paged
> + action/actor filters). Configuration surfaces: `reputation:
> visibility` rule (boards/champions/campaigns gates — actually
> enforced in `leaderboards.board`, `champions.board`, `campaigns
> .list/detail/archive` → 404 when private; PLATFORM-tier writes
> only) and `leaderboard:periods` rule (per-period enable flags —
> `compute()` refuses disabled periods; TRUST_SAFETY writes). Both
> audited with previous→next. Point corrections tightened to
> PLATFORM_ADMIN only — capability separation: read-only analytics
> (MODERATION+ANALYST+SUPPORT), reward/badge/campaign/fraud config
> (TRUST_SAFETY), point correction + system-wide settings
> (PLATFORM). Admin app: `/reputation` console with 13 sections on a
> sticky section rail — overview, rules, transactions, ranks,
> badges (artwork variants + audited manual awards), champions,
> leaderboards (period toggles + compute + runs), campaigns
> (lifecycle transitions), heritage (mission/localization/review),
> fraud & integrity (scan/assess/signals/holds/violation confirm),
> appeals, analytics, audit — writes rendered only for roles that
> can perform them. Sheriffs and Community Champions gain no admin
> access (recognition ≠ authority holds).
>
> **P15 shipped** — the public recognition archive. `ArchiveService`
> + `@Public() GET /reputation/archive/*` (token-optional):
> `jurisdictions` (countries holding archived recognition),
> `champions` (current + previous per jurisdiction — honours
> visibility gates), `board` (public snapshots — opt-out + identity
> masking + integrity + visibility gates inherited from the live
> read path), `ranks` (aggregate distribution: current + all-time
> holders per public rank), `milestones`, `campaigns` (immutable
> winners archive), `heritage` (spotlights + mission completion
> counts), `badges` + `badges/:key/holders` (issue dates preserved),
> `explained` (transparency copy — public reward rates, rank/champion
> mechanics, review path, never-published list — detector internals
> are structurally excluded, spec-pinned). Consistency doctrine: the
> archive **delegates** to the same services/tables the live surfaces
> use — no second copy, no drift; completed terms/awards/campaigns
> remain immutable (audited corrections are the only change path).
> Web: `/archive` page — champions wall with jurisdiction picker,
> tabbed boards (contributors/validators/rising), accent-driven rank
> distribution bars, seasonal winners, milestone record, heritage
> spotlights, badge holder drill-down, and the full transparency
> section — + rail nav entry.
>
> **P16 shipped** — platform integration audit + report. The reward
> engine was already wired at the write paths from P02–P12; this
> prompt verified the full surface and closed the remaining gaps.
>
> **Connected subsystems (verified):**
> | Surface | Wiring |
> |---|---|
> | Report submission | `intel.service` publish → `REPORT_SUBMITTED`, `contrib:` idempotency key = report id |
> | Validation | `verification.decide` → `REPORT_VALIDATED` (author) + `VALIDATION_CONFIRMED` (verifier, author≠validator guard — spec-pinned) + reciprocal-ring flag |
> | Corroboration | `verification` (first independent confirm) + `interactions` repost milestone → `REPORT_CORROBORATED`, source-keyed once-only |
> | Correction | `intel.service` (2 sites) → `CORRECTION_ACCEPTED` |
> | Rejection | no reward path exists — spec + grep-verified |
> | Evidence | `evidence.service` → `COMMUNITY_CONTRIBUTION`, row-keyed |
> | Idempotency | `civic_contributions.idempotencyKey` UNIQUE + P2002 → `{awarded:false}` + `earn:{id}` unique txn key — retries, dup delivery, resubmission, concurrent calls can never double-post |
> | Profiles | `/users/:handle/civic` + `CivicIdentity` card + hero emblem (P09) |
> | Community page | **P16: `/reputation/archive/community` — jurisdiction standing** (champions, top-5 board preview, milestones, aggregate contribution summary) on `/community` |
> | Search/discovery | **P16: people results now carry the public rank emblem** (`rank.{key,name,icon,accent}`) |
> | Notifications | outbox → relay → user notifications (points, milestones, placements, badges, ranks, distinctions, campaigns, heritage, integrity, appeals) |
> | Moderation | moderation acts record onto the reputation event ledger; integrity review is the reputation fraud queue — reputation never substitutes for moderation/verification |
> | Governance | untouched — sheriffs/electoral/diplomatic/commissions use separate models + roles |
> | Public archive | `/reputation/archive/*` + `/archive` (P15) |
> | Admin console | `/admin/reputation/*` + `/reputation` (P14) |
>
> **Non-goals verified**: no staff-role enum changes, no electoral
> admin permission changes, no sheriff commission changes, no
> diplomat privilege changes, no moderation restriction changes;
> no duplicate reporting/notification/geography systems — writes
> share `common/ledger`, notifications share `outbox`, geo uses
> the existing jurisdiction FKs.
>
> **Known gaps (honest):** `/champions` page predates the archive
> endpoints (works, could migrate to `archive/champions`);
> `REPORT_VALIDATED` requires the verification pipeline — reports
> validated outside it don't price; locality-scoped boards need
> enough qualifying volume to compute.
>
> **P17 shipped** — security/fairness/performance audit. Report:
>
> **Security findings** — all protected paths verified; two defects
> found and fixed: (a) `recordContribution` accepted a forged
> `contributionType` and crashed on `rule.requiredQuality` (raw
> TypeError) — now rejects cleanly with 400 before rule resolution,
> nothing written (spec-pinned); (b) `reconcile(repair)` wrote +
> bumped `version` on every clean account — now writes only on real
> drift. Verified by existing + new specs: no client-writable amount
> field exists on any public surface (award values come only from
> resolved rules, never request bodies); duplicate-key races collapse
> to one row + one award (P2002); correction inputs validated
> (non-zero integer, mandatory reason, real user, PLATFORM tier,
> actor-stamped audit); badge self-award impossible (grant + engine
> paths); historical awards/terms/campaign closures immutable
> (append-only + once-only); scoped boards resolve geography from
> contribution rows, not client input; role boundaries enforced
> server-side (MODERATION reads / TRUST_SAFETY config / PLATFORM
> corrections+settings — sheriffs and champions gain nothing).
>
> **Fairness findings** — all verified by spec: new-user progression
> (onboarding spec), volume≠rank (boards score qualifying points),
> low-quality earns zero (REJECTED/QUALIFIED gates), historical
> achievement retention (HISTORICAL holdings/terms visible),
> privacy respected (opt-out + HANDLE/ALIAS/ANONYMOUS masking on
> every public surface incl. archive), appeals restore via
> compensating entries (violation → OVERTURNED → ADJUSTMENT, all
> rows preserved).
>
> **Performance findings** (dev DB, `scripts/reputation-perf-audit.mjs`):
> balance query p50 3.8ms, ledger page 3.6ms, leaderboard snapshot
> read 3.1ms, badge collection 3.0ms, campaign aggregation 2.9ms,
> rank inputs 3.2ms, flag scan 2.3ms; 100 sequential ledger inserts
> p50 3.1ms; 40 concurrent inserts 101ms; 30 concurrent scope reads
> 23ms. All paged paths hit their indexes (EXPLAIN-verified);
> boards serve snapshots (no per-read aggregation); sweeps/computes
> are async-by-design (outbox). **Gap fixed**: window+status
> aggregation (campaign scoring, board windows, milestone sweeps)
> seq-scanned — added `@@index([status, createdAt])` (migration 53).
>
> **Data integrity** — ledger is authoritative (account balances are
> projections rebuildable via `reconcile`, spec-pinned); originals
> preserved (reversals are compensating entries, `reversalOfId`
> links the chain); award periods immutable (COMPLETED/CANCELLED
> refuse transitions; closed windows snapshot-served); rule changes
> never rewrite history (ruleVersion stamped per row, effectivity
> windows only select rules for new rows).
>
> **Regression** — 691/691 tests (50 suites) green; no existing
> functionality altered (all changes additive + the two defect fixes).
>
> **Remaining blockers** — none. Residual watch items: locality-scoped
> boards need qualifying volume; dev-scale perf numbers (larger
> datasets would benefit from periodic re-measurement).

| Prompt | Scope | Depends |
|---|---|---|
| **02** ✅ | Schema migration (models + enum) + `ReputationAccount`/`CivicRank`/`ReputationRule` seeds-empty + points engine (evaluate + write-path hooks on existing ledger sites) + `/reputation/me` upgrade. *Deferred to P03: trust computation (trustScore stays 0 until the rank engine defines reliability).* | — |
| **03** ✅ | Central points engine + configurable reward rules + anti-farming flags + admin rule/flag/correction surface. | — |
| **04** ✅ | Trust & quality engine — versioned decayed-evidence scoring, configurable labels, explainability + review path, no-authority invariant. | — |
| **05** ✅ | Civic ranks: seeded 6-rank catalogue, multi-criteria evaluation + promotion, immutable `RankHolding` history, award outbox → notification, admin create/edit/preview/impact/revoke. | 02 |
| **06** ✅ | Badges: 8-category catalogue, shared standing-criteria engine, immutable `BadgeAward` history (ACTIVE→HISTORICAL/EXPIRED/REVOKED), title supersession preserving former holders, audited manual grants (no self-award), private revocation reasons, holders wall, award outbox → notification. | 02 |
| **07** ✅ | Leaderboards: snapshot engine (geo scopes × periods × 7 categories), versioned ranking + configurable tie-breakers, integrity + opt-out gates, identity masking, paginated reads + position lookup, admin compute/journal. | 02 |
| **08** ✅ | Champion titles: `DistinctionTitle`/`ChampionTerm` lifecycle (UPCOMING→ACTIVE→COMPLETED→HISTORICAL/REVOKED), windowed jurisdictional selection with standing gates, immutable terms + ranking snapshots, audited manual grants, public wall + `/champions` page. | 04,07 |
| **09** ✅ | Civic identity: aggregated portrait service, display prefs (points/badges/stats/distinctions/boards + per-badge hiding + frame), rank-configured benefits (display-only), `/users/:handle/civic` profile extension, shared `CivicIdentity` card + hero emblem on both profile surfaces. | 03–08 |
| **09+** | Remaining surfaces: leaderboard page, badge catalogue page, notification rendering polish | 09 |
| **10** ✅ | Personal dashboard: aggregated standing/progress/positions/badges/distinctions/activity, enriched contribution history, newcomer onboarding, points + top-tier outbox notifications (day-bucketed/window-deduped), `/dashboard` page + nav. | 02–09 |
| **11** ✅ | Civic Heritage Programme: 6 configurable programmes, reviewed country localizations + neutral fallback + motif denylist, safety-noted missions with immutable completions, collective milestones (qualifying rows only), audited spotlights, `/heritage` discovery page. | 02,06 |
| **12** ✅ | Civic seasons & campaigns: 7 configurable types, guarded lifecycle (DRAFT→SCHEDULED→ACTIVE→PAUSED/COMPLETED/CANCELLED), qualifying-event scoring ×multiplier, eligibility + integrity gates, winners archive + campaign badges, started/milestone/awarded/completed notifications, `/campaigns` page. | 02,06 |
| **12+** ✅ | Integrity engine: 6 configurable detectors → deduped advisory flags, weighted risk rollup (CLEAR→RESTRICTED) + deferred-award holds with auto-release, human-confirmed violations with compensating reversals + trust/rank recalc, appeal loop restoring via compensating entries, admin review surface + `/integrity` member page. | 02,04 |
| **13** ✅ | Admin console in `apps/admin`: overview/transactions/audit/analytics/visibility read surface, `leaderboard:periods` config, enforced public-visibility gates, PLATFORM-tier corrections + settings, `/reputation` 13-section console. | 04,12 |
| **14** ✅ | Public recognition archive: `@Public() /reputation/archive/*` (champions, boards, rank distribution, milestones, seasonal winners, heritage, badge holders, explained), delegation-based consistency, `/archive` page + transparency section. | 05–12 |
| **15** ✅ | Platform integration: verified all lifecycle write paths + idempotency + non-goals; `archive/community` jurisdiction standing endpoint; `/community` standing section; rank emblem in search people results; integration report. | all |
| **14+** | Milestones/cultural programmes on CommunityMission + mission-linked badges | 04 |
| **15** | Security audit + production gate + monitoring + deployment doc | all |

**Ordering rationale**: the ledger and points engine are the foundation
everything reads; ranks/badges/leaderboards are independent of each
other once points+trust exist; surfaces and fraud harden after the
computation core is verifiably correct — mirroring how governance built
entities → enforcement → transparency → oversight.
