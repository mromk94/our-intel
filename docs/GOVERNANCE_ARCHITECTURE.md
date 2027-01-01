# OUR INTEL — COMMUNITY GOVERNANCE ARCHITECTURE

Status: **design document — no code yet.** Audit date basis: `main @ c1fc476`.

---

## 1. Existing architecture audit

### 1.1 Identity, roles & RBAC

- **`User.role : UserRole`** — `USER, ANALYST, SUPPORT_AGENT,
  VERIFICATION_REVIEWER, MODERATOR, GEO_ADMIN, TRUST_SAFETY_LEAD,
  PLATFORM_ADMIN, SUPER_ADMIN` (`schema.prisma:26`).
- **`UserStatus`** — `ACTIVE | SUSPENDED | DELETED` (+ `deletedAt`
  soft-delete). `AuthGuard` rejects non-ACTIVE/deleted sessions at
  token resolution (`auth.guard.ts:48`).
- **Guard chain** (global, `app.module.ts:129–131`):
  `AuthGuard` → `RolesGuard` → `GlobalRateLimitGuard`.
- **`RolesGuard`** — `@Roles(...)` metadata, `SUPER_ADMIN` bypasses every
  check server-side (`roles.guard.ts`).
- **`staff-roles.ts`** — grouped sets: `STAFF_READ` (all ops staff +
  `ANALYST`), `MODERATION` (PLATFORM_ADMIN, TRUST_SAFETY_LEAD, MODERATOR),
  `VERIFICATION`, `TRUST_SAFETY`, `GEOGRAPHY`, `PLATFORM`
  (`['PLATFORM_ADMIN']` only), and `ROLE_RANK` for grant ordering.
- **Role grants** — `AdminService.setUserRole` enforces
  *can't grant at/above own rank, can't modify at/above own rank*
  (`admin.service.ts:118`). Only `@Roles(...PLATFORM)` can reach it.

### 1.2 The `role !== 'USER'` convention — critical finding

Five call-sites treat *any non-USER role* as privileged:

| Site | Effect a new non-USER role silently inherits |
|---|---|
| `intel.service.ts:459` | Edit **any published report's** title/description/address |
| `clips.service.ts:308` | Edit **any clip's** metadata |
| `media.service.ts:36` | Sign media uploads onto **other users'** reports |
| `diplomatic.service.ts:68` | `staff-coverage` — clears **all** `CountryAccessPolicy` restrictions |
| `live.service.ts:255` | Staff flag in live broadcast handling |

**Consequence:** adding `SHERIFF` or `ELECTORAL_ADMIN` to `UserRole`
without tightening these checks hands them powers far outside their
mandate (a "sheriff" could edit any report globally; an electoral admin
would inherit staff content-edit + media-sign surface). The design below
handles this — see §4 and §9.

### 1.3 Diplomat

`residencyLevel: DIPLOMAT` on **`user_profiles`**, not a `UserRole`
(`diplomatic.service.ts`). Platform-granted, never self-assignable, never
demoted by `residencyVerified`. Effect is strictly regional access
(`checkAccess`, `restrictedCountryIds` feed/map filters) — no admin
surface anywhere. Staff (`role !== 'USER'`) get `staff-coverage`.

### 1.4 Geographic hierarchy

`Country → AdministrativeArea (self-parented, .level, .parentId) →
Locality (.adminAreaId) → Landmark (.localityId/.adminAreaId)`.
Reports carry `countryId/adminAreaId/localityId/landmarkId`;
profiles carry `countryId` + `homeLocalityId` — everything needed for a
jurisdiction resolver already exists.

### 1.5 Moderation pipeline (complete, reusable)

`ContentReport` → `ModerationCase` (priority queue, dedup by target) →
`ModerationAction` — kinds: `NOTE, WARNING, ESCALATION, CONTENT_REMOVAL,
VISIBILITY_RESTRICTION, ACCOUNT_RESTRICTION, ACCOUNT_SUSPENSION,
ACCOUNT_BAN, REINSTATEMENT` — with real enforcement inside
`ModerationService.takeAction` (report `lifecycle=REMOVED`,
`visibility=RESTRICTED`, `Comment.status=HIDDEN`, `UserRestriction`
rows, `User.status=SUSPENDED`), atomic case-status transitions,
`AuditLog` + `MODERATION_ACTION` reputation events in the same tx.

- **Scoped write restrictions** — `UserRestriction(kind: POST_INTEL |
  COMMENT | REACT | MESSAGE | ALL_WRITE, expiresAt, liftedAt)`; enforced
  at write time via `assertNotRestricted` in intel/interactions/clips/
  live/messaging.
- **Suspension** — status flip; `AuthGuard` kills all sessions.
- **Appeals** — `Appeal` ↔ `ModerationAction`; approve = lift
  restrictions + reactivate (admin.decideAppeal).
- **Reporting** — any user files `ContentReport` via
  `POST /v1/moderation/report`; escalated reasons (PRIVACY/VIOLENCE)
  auto-open verification reviews.

### 1.6 Audit, notifications, dashboard

- `AuditLog` — append-only, created inside the same transaction as the
  action (`action` namespaced: `moderation.*`, `admin.*`, `security.*`,
  `diplomatic.*`).
- `PrivilegedAccessLog` — mandatory justification for sensitive reveals.
- **Notifications** — `NotificationDispatchService.notify({userId, kind,
  title, body, targetType, targetId, dedupeKey, frequency})` →
  `Notification` + `NotificationDelivery` honoring prefs/quiet hours/
  digest; relay delivers SOCKET/PUSH. `NotificationKind` (16 values) —
  `SYSTEM` fits governance today; a dedicated kind is cheap.
- **Outbox** — `OutboxEvent` rows in the state-change tx, relay
  (`outbox-relay.service.ts`, `setInterval` tick) publishes.
- **Schedulers** — `setInterval`-based tick services already exist
  (outbox relay, briefing) — the same pattern covers election
  phase transitions + term expiry.
- **Admin app** (`apps/admin/(panel)/`) — users, moderation, appeals,
  security, access, geo, intel, media, verification, analytics, config.
- **Community module** — missions/achievements/contributions/digest only;
  no moderation function.

### 1.7 Elections / voting

**None exist.** No election, ballot, or voting models or endpoints.

---

## 2. Governance architecture — the load-bearing decision

**Sheriff authority must be a *commission*, never a `UserRole`.**

`UserRole` is *ambient, global, and ambient-authority*: every
`@Roles`-gated endpoint and every `role !== 'USER'` check responds to it
platform-wide, forever. There is no mechanism to scope a role by
jurisdiction — bolted-on checks would fight the enum's nature and every
new `role !== 'USER'` site would silently re-leak powers.

Instead:

```
users.role stays USER                    (zero blast radius)
        +
SheriffCommission row (userId × jurisdiction)   (the entire authority)
        +
service-layer jurisdiction + target checks       (enforcement point)
```

A sheriff reaches **no** existing `@Roles` endpoint (they stay `USER`).
Their powers live only in new `governance` endpoints that verify
`active commission ∩ target jurisdiction` inside the service on every
call — revocable instantly, auditable per-action, impossible to exceed
because the code paths physically don't exist for them elsewhere.

**Electoral Admin** is different: it is a genuine *platform staff tier*
with a dedicated (not general) surface — warranted as a real
`UserRole.ELECTORAL_ADMIN`, admitted **only** into a new `ELECTORAL`
role-set, and **never** added to `STAFF_READ`, `MODERATION`,
`VERIFICATION`, `TRUST_SAFETY`, `GEOGRAPHY`, or `PLATFORM`. The five
`role !== 'USER'` escape hatches (§1.2) are tightened so the tier gets
diplomatic *visibility* (needed to oversee community elections) but **not**
content-edit/media-sign/live-staff powers.

### Role hierarchy (target state)

```
SUPER_ADMIN            ultimate authority; bypasses RolesGuard (unchanged)
PLATFORM_ADMIN         full ops surface (unchanged)
ELECTORAL_ADMIN        NEW — election management, certification,
                       commission oversight only (ELECTORAL role-set)
TRUST_SAFETY_LEAD      (unchanged)
MODERATOR              (unchanged)
GEO_ADMIN / VERIFICATION_REVIEWER / SUPPORT_AGENT / ANALYST  (unchanged)

DIPLOMAT               classification on user_profiles — unchanged;
                       can never hold a commission, never be a sheriff
                       target, never be moderated by a sheriff

SHERIFF                NOT a role — an elected, jurisdiction-bound
                       commission on an ordinary USER account

USER                   community users — the sheriff's only subject class
```

`ROLE_RANK` (grant-ordering): insert `ELECTORAL_ADMIN` between
`TRUST_SAFETY_LEAD` and `PLATFORM_ADMIN` → only `PLATFORM_ADMIN` /
`SUPER_ADMIN` can grant it, and it can grant nothing (it never reaches
`setUserRole` — that endpoint stays `@Roles(...PLATFORM)`).

---

## 3. Permission matrix

Legend: ✓ allowed · — denied · ⊘ scoped

| Capability | USER | SHERIFF (in jurisdiction) | ELECTORAL_ADMIN | MODERATOR | PLATFORM_ADMIN | SUPER_ADMIN |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Post/report/comment/react | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| File content reports | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Vote in community elections | ⊘ eligible voters | ✓ (not own election) | — (recused) | ✓ | ✓ | ✓ |
| Run for sheriff | ⊘ eligible | n/a (holds office) | — (recused) | — | — | — |
| View jurisdiction case queue | — | ⊘ own jurisdiction only | ✓ oversight view | ✓ global | ✓ | ✓ |
| Warn / note user | — | ⊘ in-jurisdiction, USER targets only | — | ✓ | ✓ | ✓ |
| Content removal / visibility restriction | — | ⊘ in-jurisdiction, action queued to oversight | — | ✓ global | ✓ | ✓ |
| Scoped `UserRestriction` (POST_INTEL/COMMENT/REACT/MESSAGE) | — | ⊘ in-jurisdiction, capped duration | — | ✓ | ✓ | ✓ |
| Suspend / ban accounts | — | — | — | ⊘ via cases | ✓ | ✓ |
| Lift restrictions / decide appeals | — | — | — | ✓ | ✓ | ✓ |
| Manage elections (schedule/cancel/disqualify) | — | — | ✓ | — | ✓ | ✓ |
| Certify elections / commission sheriffs | — | — | ✓ | — | ✓ | ✓ |
| Suspend / revoke commissions | — | — | ✓ | — | ✓ | ✓ |
| Decide election challenges | — | — | ✓ | — | ✓ | ✓ |
| Reverse a sheriff action | — | — | ✓ | ✓ | ✓ | ✓ |
| Grant roles | — | — | — | — | ⊘ below own rank | ✓ |
| Platform config / broadcast | — | — | — | — | ✓ | ✓ |
| Privileged reveals (anon author, coords) | — | — | — | — | ⊘ TRUST_SAFETY | ✓ |
| Admin console login | — | — | ⊘ governance panel only | ✓ | ✓ | ✓ |

**Hard invariants (enforced in `GovernanceService.assertSheriffTargetable`,
executed at action time — never from a cached queue row):**

1. Sheriff's commission is `ACTIVE`, unexpired.
2. Target's resolved geo is inside the commission's jurisdiction.
3. Target user's `role === 'USER'` (any staff role → reject).
4. Target holds no active `SheriffCommission` (sheriff ≠ sheriff).
5. Target `profile.residencyLevel !== 'DIPLOMAT'` (diplomatic immunity).
6. Target ≠ the acting sheriff (no self-moderation).
7. Action kind ∈ the sheriff subset: `NOTE, WARNING,
   VISIBILITY_RESTRICTION, CONTENT_REMOVAL, ACCOUNT_RESTRICTION`
   (scoped kinds only, mandatory `expiresAt`).
   `ACCOUNT_SUSPENSION/BAN`, `REINSTATEMENT`, `ESCALATION` —
   never available to sheriffs.

---

## 4. Database design

```prisma
enum JurisdictionLevel { COUNTRY ADMIN_AREA LOCALITY }

enum ElectionStatus {
  SCHEDULED        // created, future window
  NOMINATIONS      // candidacies open
  VOTING           // ballots open
  TALLYING         // closed, awaiting certification
  CERTIFIED        // sealed; commission(s) issued
  CHALLENGED       // under challenge review
  CANCELLED        // voided by electoral admin / global admin
}

enum CandidacyStatus { NOMINATED ACCEPTED WITHDRAWN REJECTED DISQUALIFIED }

enum CommissionStatus { ACTIVE SUSPENDED REVOKED EXPIRED RESIGNED }

enum ChallengeStatus { OPEN UPHELD REJECTED }

/// A community election for one jurisdiction node.
model CommunityElection {
  id               String           @id @default(uuid()) @db.Uuid
  level            JurisdictionLevel
  countryId        String           @map("country_id") @db.Uuid
  adminAreaId      String?          @map("admin_area_id") @db.Uuid
  localityId       String?          @map("locality_id") @db.Uuid
  seats            Int              @default(1)
  status           ElectionStatus   @default(SCHEDULED)
  nominationsOpenAt  DateTime       @map("nominations_open_at")  @db.Timestamptz
  nominationsCloseAt DateTime       @map("nominations_close_at") @db.Timestamptz
  votingOpenAt     DateTime         @map("voting_open_at")  @db.Timestamptz
  votingCloseAt    DateTime         @map("voting_close_at") @db.Timestamptz
  createdById      String           @map("created_by_id") @db.Uuid
  tallySnapshot    Json?            @map("tally_snapshot") @db.JsonB   // counts at close — tamper-evidence
  certifiedById    String?          @map("certified_by_id") @db.Uuid
  certifiedAt      DateTime?        @map("certified_at") @db.Timestamptz
  cancelledReason  String?          @map("cancelled_reason")
  createdAt        DateTime         @default(now()) @map("created_at") @db.Timestamptz

  candidacies ElectionCandidacy[]
  ballots     ElectionBallot[]
  challenges  ElectionChallenge[]
  commissions SheriffCommission[]

  @@index([status, votingCloseAt])
  @@index([countryId, adminAreaId, localityId])
  @@map("community_elections")
}

model ElectionCandidacy {
  id         String          @id @default(uuid()) @db.Uuid
  electionId String          @map("election_id") @db.Uuid
  userId     String          @map("user_id") @db.Uuid
  statement  String?         @db.VarChar(2000)
  status     CandidacyStatus @default(NOMINATED)
  decidedById String?        @map("decided_by_id") @db.Uuid   // disqualifier
  createdAt  DateTime        @default(now()) @map("created_at") @db.Timestamptz

  election CommunityElection @relation(fields: [electionId], references: [id], onDelete: Cascade)
  ballots  ElectionBallot[]

  @@unique([electionId, userId])
  @@index([userId])
  @@map("election_candidacies")
}

/// WHO voted — the participation ledger. Unique per (election, voter);
/// this is the one-person-one-ballot nullifier. Carries NO choice.
model ElectionParticipation {
  id         String   @id @default(uuid()) @db.Uuid
  electionId String   @map("election_id") @db.Uuid
  voterId    String   @map("voter_id") @db.Uuid
  createdAt  DateTime @default(now()) @map("created_at") @db.Timestamptz

  election CommunityElection @relation(fields: [electionId], references: [id], onDelete: Cascade)
  voter    User              @relation(fields: [voterId], references: [id], onDelete: Cascade)

  @@unique([electionId, voterId])
  @@map("election_participations")
}

/// WHAT was cast — the anonymous ballot. There is intentionally NO
/// voter column: participation and ballot are written in one
/// transaction but live in separate tables with no shared key.
/// `receiptHash` is the SHA-256 of a one-time bearer code shown to the
/// voter once — it lets the voter verify inclusion without any link
/// to identity (no plaintext receipt is stored).
model ElectionBallot {
  id          String   @id @default(uuid()) @db.Uuid
  electionId  String   @map("election_id") @db.Uuid
  candidacyId String   @map("candidacy_id") @db.Uuid
  receiptHash String   @map("receipt_hash") @db.VarChar(64)
  createdAt   DateTime @default(now()) @map("created_at") @db.Timestamptz

  election  CommunityElection  @relation(fields: [electionId], references: [id], onDelete: Cascade)
  candidacy ElectionCandidacy  @relation(fields: [candidacyId], references: [id], onDelete: Cascade)

  @@unique([receiptHash])
  @@index([electionId, candidacyId])
  @@map("election_ballots")
}

/// The elected office — jurisdiction-bound community moderator.
model SheriffCommission {
  id          String           @id @default(uuid()) @db.Uuid
  userId      String           @map("user_id") @db.Uuid
  electionId  String?          @map("election_id") @db.Uuid   // null = direct appointment
  level       JurisdictionLevel
  countryId   String           @map("country_id") @db.Uuid
  adminAreaId String?          @map("admin_area_id") @db.Uuid
  localityId  String?          @map("locality_id") @db.Uuid
  status      CommissionStatus @default(ACTIVE)
  termStartAt DateTime         @map("term_start_at") @db.Timestamptz
  termEndsAt  DateTime         @map("term_ends_at") @db.Timestamptz
  appointedById String         @map("appointed_by_id") @db.Uuid // electoral admin
  revokedById  String?         @map("revoked_by_id") @db.Uuid
  revokedAt    DateTime?       @map("revoked_at") @db.Timestamptz
  revokeReason String?         @map("revoke_reason")
  suspendedById/At/Reason      // SUSPENDED record
  resignedAt/Reason            // holder-initiated resignation
  isCaretaker  Boolean         // temporary officer — publicly flagged
  caretakerJustification String?
  followUpElectionId String?   // caretaker successor obligation
  commissionRef    String?     // public appointment ref — OI-C-…
  certificationRef String?     // the election resultRef that minted it
  createdAt   DateTime         @default(now()) @map("created_at") @db.Timestamptz

  election CommunityElection? @relation(fields: [electionId], references: [id], onDelete: SetNull)
  actions  SheriffAction[]

  // one ACTIVE commission per user — partial unique index via migration
  @@index([userId, status])
  @@index([countryId, adminAreaId, localityId, status])
  @@map("sheriff_commissions")
}

/// Links a sheriff-originated ModerationAction back to its commission —
/// oversight, reversal queries, accountability stats. The action itself
/// is a normal ModerationAction, so appeals/enforcement reuse the
/// existing pipeline untouched.
model SheriffAction {
  id           String   @id @default(uuid()) @db.Uuid
  commissionId String   @map("commission_id") @db.Uuid
  actionId     String   @unique @map("action_id") @db.Uuid      // moderation_actions.id
  caseId       String   @map("case_id") @db.Uuid                // moderation_cases.id
  jurisdiction Json     @map("jurisdiction") @db.JsonB          // resolved target geo snapshot
  reversedById String?  @map("reversed_by_id") @db.Uuid
  reversedAt   DateTime? @map("reversed_at") @db.Timestamptz
  createdAt    DateTime @default(now()) @map("created_at") @db.Timestamptz

  commission SheriffCommission @relation(fields: [commissionId], references: [id])
  action     ModerationAction  @relation(fields: [actionId], references: [id], onDelete: Cascade)

  @@index([commissionId, createdAt])
  @@map("sheriff_actions")
}

/// Dispute against an election's conduct or tally.
model ElectionChallenge {
  id          String          @id @default(uuid()) @db.Uuid
  electionId  String          @map("election_id") @db.Uuid
  challengerId String         @map("challenger_id") @db.Uuid
  body        String          @db.VarChar(2000)
  status      ChallengeStatus @default(OPEN)
  decisionById String?        @map("decision_by_id") @db.Uuid
  decisionNote String?        @map("decision_note")
  decidedAt   DateTime?       @map("decided_at") @db.Timestamptz
  createdAt   DateTime        @default(now()) @map("created_at") @db.Timestamptz

  election CommunityElection @relation(fields: [electionId], references: [id], onDelete: Cascade)

  @@index([electionId, status])
  @@map("election_challenges")
}
```

`UserRole` gains **`ELECTORAL_ADMIN`**; `NotificationKind` gains
**`GOVERNANCE`** (nominations open, voting open, results certified,
commission issued/suspended/revoked, sheriff-action warnings).

`User` relations: `candidacies`, `electionParticipations` (WHO voted —
not exposed), `commissions` (public on profile as the "Sheriff of X" badge),
`electionsCreated`, `challengesFiled`.

`ModerationAction` relations: `sheriffAction SheriffAction?`.

---

## 5. Jurisdiction model

A jurisdiction is one geo node: `{level, countryId, adminAreaId?,
localityId?}` (`countryId` always populated — the containment root).

`JurisdictionService` resolves any target into its geo chain and tests
containment **server-side only**:

```
report target   → report.countryId / adminAreaId / localityId
comment target  → parent report's geo
user target     → profile.homeLocalityId → locality.adminAreaId
                  → area.countryId  (fallback profile.countryId)
incident target → incident country/adminArea/location chain
```

Containment: `LOCALITY` commission covers that locality (and its
landmarks); `ADMIN_AREA` covers the area + descendant areas (`parentId`
walk) + their localities; `COUNTRY` covers all descendants. Admin-area
descendants resolved via a bounded recursive CTE or memoized parent
walk — both already postgis-free string FKs.

Client-submitted jurisdiction hints are ignored entirely — the service
recomputes from the target row every call.

---

## 6. Election lifecycle

```
SCHEDULED ──(sweep @ nominationsOpenAt)──▶ NOMINATIONS
NOMINATIONS ──(sweep @ nominationsCloseAt; ≥1 ACCEPTED candidacy
               else auto-CANCELLED)──▶ VOTING
VOTING ──(sweep @ votingCloseAt → write tallySnapshot)──▶ TALLYING
TALLYING ──(electoral admin: certify)──▶ CERTIFIED
           └ SheriffCommission rows minted for winners
TALLYING ──(challenge filed)──▶ CHALLENGED ──(decision)──▶ TALLYING|CANCELLED
any pre-certification state ──(admin cancel + reason)──▶ CANCELLED
```

- **Phase transitions** — a `GovernanceSweepService` (`setInterval` tick,
  same pattern as outbox-relay/briefing) advances due elections inside
  transactions; every transition writes an `audit_logs` row
  (`governance.election_*`) + `GOVERNANCE` notifications to followers of
  that jurisdiction (`GeoFollow`/`AreaFollow` — the fan-out already
  exists for alerts).
- **Eligibility** (candidate + voter, checked at action time):
  `status=ACTIVE`, `role='USER'`, no active commission, no active
  `ALL_WRITE` restriction, account age ≥ `governance.minAccountAgeDays`
  (PlatformConfig, default 30), home geo inside jurisdiction
  (`homeLocalityId` → chain, or verified `countryId` for COUNTRY
  elections). Staff + diplomats may vote if resident but may not run.
- **Nomination** — self-nomination + statement; electoral admin may
  `DISQUALIFY` with reason (audited); candidacy `ACCEPTED` by default.
- **Ballot** — participation (`WHO`) and ballot (`WHAT`) are split into
  two tables written in one transaction. `election_participations`
  unique `(electionId, voterId)` is the nullifier (P2002 → 409, so
  concurrent double-votes can't pass); `election_ballots` has no voter
  column at all — no read path or join can produce a voter→choice map.
  A one-time bearer `receipt` (24B random, base64url) is returned once;
  only its SHA-256 is stored, powering `GET …/receipt?code=` inclusion
  verification. Recusal: the election's creator cannot vote
  (`voterRules.allowCreatorVote` lifts) and candidates cannot self-vote
  (`candidateRules.allowSelfVote` lifts). Ballot read APIs return
  counts/aggregates only.
- **Tally** — on `votingCloseAt` the sweep freezes a **structured,
  tamper-evident snapshot** into `tallySnapshot`: `{version, counts,
  turnout, computedAt, digest}`. `version` (`plurality-1.0`) preserves
  the counting rules; `digest` is sha256 over the canonical tally
  (election id + voting close + version + sorted counts). The freeze is
  a single status-guarded `updateMany` — concurrent workers can't
  double-freeze — and electoral admins are notified.
- **Verification** — `GET governance/admin/elections/:id/verification`
  (`election.tally`) runs the pre-certification checklist and returns
  every check: status, open challenges, snapshot↔live-recount drift,
  digest recomputation, duplicate participation, out-of-window ballots,
  quorum. The same report gates `certify` — any failed check refuses
  with `governance.certify_blocked` + the full report audited.
- **Certification** — electoral admin certifies: the verification
  report must pass; winners = top `seats` ACCEPTED candidacies by the
  configured deterministic tie-break; then ONE transaction mints
  `SheriffCommission`(s), expires same-node caretakers, and writes the
  certification record: `certifiedById`, `certifiedAt`,
  `certifiedReviewerId` (countersigner when second-review is on), and
  **`resultRef`** — `OI-{election}-{digest}` — the official reference,
  bound to the verified tally. Results are never rewritten: certified
  rows are terminal and the snapshot has no update path.
- **Challenge** — eligible voter files during `TALLYING` on published
  grounds (`ChallengeKind`: candidate disqualification / voting
  irregularity / suspected manipulation / eligibility dispute / tally
  discrepancy / procedural violation) with optional evidence; the
  election moves to `CHALLENGED` and certification pauses. An electoral
  admin (or higher) decides — upheld → `CANCELLED` (countersigned when
  second-review is on), rejected → `TALLYING`. The reviewer
  (`decisionById`), `decisionNote`, and `decidedAt` are recorded.

---

## 7. Moderation lifecycle (sheriff track)

```
community reports / sheriff observation
        │
        ▼
Sheriff opens case in own jurisdiction
(existing ModerationCase, dedup rules unchanged)
        │
        ▼
sheriffAct() ── GovernanceService checks §3 invariants ──▶
ModerationService.takeAction()  (unchanged enforcement core)
        │
        ▼
ModerationAction + SheriffAction link (commission, jurisdiction snapshot)
        │
        ├─▶ subject notified (GOVERNANCE kind) + may appeal (existing flow)
        ├─▶ electoral-admin oversight queue (scoped, per jurisdiction)
        └─▶ reversal path: electoral admin / global staff issue corrective
            ModerationAction + mark SheriffAction.reversed*
```

- **Case queue scoping** — `GET /v1/governance/sheriff/cases` filters
  `ModerationCase` by jurisdiction containment of the target (resolved
  per row); sheriffs never see the global queue.
- **Accountability stats** — per commission: actions taken, reversed
  count, appeals filed/upheld, expiry — surfaced to electoral admins and
  (publicly, as aggregates) on the jurisdiction page.
- **Term expiry / suspension / revocation** — sweep expires
  `termEndsAt`; electoral admins + `MODERATION`-set staff can
  `SUSPEND`/`REVOKE` (mandatory reason, audited, subject notified).
  A suspended/revoked commission fails invariant #1 instantly — no
  caching, no grace.
- **Recall** — (phase 2) recall election on the same machinery,
  triggered by challenge threshold or admin.

---

## 8. API + module layout

New `modules/governance/` (registered in `app.module.ts`):

| Endpoint | Guard |
|---|---|
| `GET /v1/governance/jurisdictions` — commissions + open elections by geo | `@Public` |
| `GET /v1/governance/elections?countryId&adminAreaId&localityId` | `@Public` |
| `GET /v1/governance/elections/:id` — candidacies + tally counts (no voter data) | `@Public` |
| `POST /v1/governance/elections/:id/nominate` | auth — eligibility-checked |
| `POST /v1/governance/elections/:id/vote` | auth — one-ballot DB unique |
| `POST /v1/governance/elections/:id/challenge` | auth — eligible voters |
| `GET /v1/governance/sheriff/cases` — jurisdiction-scoped queue | active commission |
| `POST /v1/governance/sheriff/cases/:id/actions` — sheriff subset only | active commission + invariants |
| `GET /v1/governance/sheriff/record` — own commission + stats | active commission |
| `POST /v1/governance/admin/elections` — schedule | `@Roles(...ELECTORAL)` |
| `POST /v1/governance/admin/elections/:id/cancel|disqualify|certify` | `@Roles(...ELECTORAL)` |
| `POST /v1/governance/admin/challenges/:id/decide` | `@Roles(...ELECTORAL)` |
| `GET /v1/governance/admin/commissions?…` + `POST …/:id/suspend|revoke` | `@Roles(...ELECTORAL)` |
| `POST /v1/governance/admin/sheriff-actions/:id/reverse` | `@Roles(...ELECTORAL, ...MODERATION)` |

`staff-roles.ts`: `ELECTORAL = ['PLATFORM_ADMIN', 'ELECTORAL_ADMIN']`.

UI: admin app gains a **Governance** panel (elections, commissions,
oversight queue, challenges). Web `/community` pages list elections +
vote UI; profile shows "Sheriff of {jurisdiction}" badge from the
active commission (read-only). Mobile follows.

---

## 9. Security risks & mitigations

| Risk | Mitigation |
|---|---|
| New `UserRole` value tripping `role !== 'USER'` conventions (§1.2 — edit-any-report, media-sign, live staff) | **Commission model for sheriffs** (no role). For `ELECTORAL_ADMIN`: keep diplomatic visibility; tighten `intel.service.ts:459`, `clips.service.ts:308`, `media.service.ts:36`, `live.service.ts:255` from `role === 'USER'` to a named content-staff set (`PLATFORM_ADMIN, MODERATOR, TRUST_SAFETY_LEAD`) — behavior identical for every existing role, closes the leak. |
| Sheriff reaching `@Roles` endpoints | Impossible — sheriffs keep `role=USER`. |
| Jurisdiction spoofing via client input | Server resolves containment from the target row on every action; client hints ignored. |
| Sheriff moderating staff/diplomats/self/other sheriffs | `assertSheriffTargetable` — fresh target read at action time, all 7 invariants, 403 otherwise. |
| Ballot stuffing / sockpuppets | `@@unique(electionId, voterId)` on `election_participations` — participation first in the tx, so a duplicate aborts before any anonymous ballot lands; eligibility (age, status, no ALL_WRITE, jurisdiction residency); `failedAttempts`-style anomaly detection is a phase-2 hook. |
| Vote privacy | **Split ledger**: `election_ballots` has no voter column (nothing to leak — not just unserialized); participation rows carry no choice; receipt verification proves inclusion via one-way hash, not identity. Ballot APIs return aggregates only. Caveat (documented, not claimed away): an operator with raw DB access could correlate participation and ballot `createdAt` timestamps for timing attacks, and row-insert order is weakly correlating — this is **server-side anonymity at the application-record layer**, not cryptographic anonymity; a mix-net/encryption scheme remains future work and would need independent assessment before stronger claims. |
| Receipt forgery / tracking | Receipt is a 24-byte one-time bearer code; only its SHA-256 is stored. `GET …/receipt?code=` returns counted/not-found — no enumeration (unique hash, no list API), no identity attached. |
| Duplicate-vote race | Participation `create` precedes ballot `create` inside one transaction; the unique index rejects the second inserter (P2002→409) — verified under concurrency in specs. |
| Election tampering by the certifier | `tallySnapshot` frozen at close with a canonical **digest**; certification requires the full verification report to pass (recount match, digest recompute, no dup participation, no out-of-window ballots, quorum, no open challenge); `certify_blocked` audits the failures; challenges pause certification; certified rows are terminal with no result-rewrite path. |
| Electoral admin self-dealing (running where they officiate) | Recusal rule — electoral admins can't nominate/vote in elections they manage (invariant #3 already blocks candidacy: `role='USER'` required). |
| Stale commission after expiry/revocation | `isActiveCommission` evaluated fresh per action (`status=ACTIVE AND termEndsAt > now`); sweep backstops expiry transitions. |
| Sheriff mass-targeting | Per-sheriff rate limit (`rl:sheriff:{commissionId}`) on actions; capped restriction durations; full `SheriffAction` ledger + reversal trail. |
| Queue snapshot drift (user promoted to diplomat after case opened) | Target checks run at **action time** against current `profile.residencyLevel`/`role`. |
| `setUserRole` escalation | Unchanged — `PLATFORM`-gated; electoral admins can't reach it. |

---

## 10. Implementation plan

**Phase 0 — foundation (no behavior change)** ✅ landed
1. `UserRole.ELECTORAL_ADMIN`, `ROLE_RANK` insert, `ELECTORAL` role-set
   (`staff-roles.ts`; mirrored in `apps/admin/lib/auth.tsx` + grant dropdown).
2. Tightened the five `role !== 'USER'` sites (§9 row 1) to purpose sets —
   `CONTENT_STAFF` (intel/clips/media), `DIPLOMATIC_COVERAGE`
   (diplomatic), `LIVE_STAFF` (live) — zero functional change for existing
   roles; ELECTORAL_ADMIN is a member of none.
3. Migration `20270104120000_governance_foundation` — new enums + 6
   models; generated via `migrate diff` (pre-existing misordered
   `20260101*` names break shadow replay — see note below); seeds create
   `electoral@ourintel.local`.
4. `modules/governance/` skeleton — `GovernanceService` exposes the
   authority primitives (`activeCommissions`, `commissionCovers`,
   `assertSheriffTarget`, jurisdiction resolvers) and one read-only
   endpoint `GET /v1/governance/sheriff/mine`; 22 new specs cover every
   boundary invariant. No sheriff powers activated.

> **Ops note**: migrations `20260101*_p1x` sort before `init` by name, so
> `migrate dev`'s shadow replay fails (P3006) — pre-existing. New
> migrations are generated with `prisma migrate diff
> --from-schema-datamodel <git-HEAD schema> --to-schema-datamodel
> schema.prisma`, applied with `db execute`, and recorded with
> `migrate resolve --applied`.

**Phase 1 — jurisdiction + elections core** ✅ landed
4. `GovernanceService` gained descendant-aware containment
   (`descendantAreaIds` BFS over `parentId`, `nodeCovers`,
   `assertSheriffTargetDeep`); `GovernanceSweepService` ticks every 30s —
   SCHEDULED→NOMINATIONS→VOTING→TALLYING (+auto-CANCELLED on zero
   candidacies), freezes `tallySnapshot` at close, expires commissions at
   term end — all status-guarded `updateMany` (idempotent races) + audit
   + GOVERNANCE notification fan-out.
5. `ElectionsService` + controllers: public list/get/jurisdictions
   (tallies only post-close, no voter→choice ever); auth
   nominate/withdraw/vote/challenge — eligibility (ACTIVE, account age ≥
   `governance.minAccountAgeDays`, no ALL_WRITE, residency inside node via
   `nodeCovers`; candidates additionally USER-role + no live commission);
   one-ballot via DB unique (P2002→409); challenge (voters only,
   TALLYING only, one open at a time) → CHALLENGED.
6. `certify` — snapshot↔live-recount drift check (drift ⇒
   `certify_blocked` audit + 409), top-`seats` winners (votes desc,
   earliest candidacy tie-break), `SheriffCommission` mint
   (`governance.sheriffTermDays`, default 90) + winner/follower
   notifications + audit. `appoint` = bootstrap path (electionId null).
   Commission suspend/revoke, challenge decide, oversight lists — all
   `@Roles(...ELECTORAL)`. `TargetType.ELECTION` added for deep links.

**Phase 1b — Civic Charter (PROMPT 02)** ✅ landed
6b. `CharterVersion` (immutable once PUBLISHED — `updateDraft` rejects
    non-DRAFT, `publish` supersedes the prior charter atomically),
    `CharterAmendment` (member-proposed, PLATFORM-decided; approval mints
    the next PUBLISHED version linked to the amendment),
    `GovernancePolicy` registry (dotted machine keys ↔ article refs, kept
    separate from prose — prose never compiles to permissions).
    `ModerationAction.charterVersionId` auto-stamps the charter in force
    at decision time; `policyKeys` records asserted provisions.
    Constitutional tier is PLATFORM-gated (separation of powers):
    `governance/admin/charter/*` + `governance/admin/policies` are
    `@Roles(...PLATFORM)`, NOT ELECTORAL. Public read surface:
    `GET governance/charter[/versions[/:v]]`, `policies`; member
    amendments propose/mine/withdraw. Seeded v1.0 — 16 articles + 9
    machine-enforceable policies (`npm run seed:charter`). Web `/charter`
    (article TOC, version history, member amendment proposals) + admin
    `/charter` (versions, amendment queue, policy registry).

**Phase 1c — centralized governance RBAC (PROMPT 03)** ✅ landed
6c. `governance.policy.ts` — the permission catalog
    (`governance.read`, `election.participate`, `election.manage`,
    `commission.manage`, `sheriff.moderate`, `oversight.view`,
    `appeal.review`, `admin.override`). `sheriff.moderate` is
    commission-derived only — never role-derived. `GovernanceService`
    gained `permissionsFor` (surfaced via `sheriff/mine`),
    `assertCommissionActive`, `requireActivePolicies` (charter registry
    gate — authority fails closed when provisions aren't ACTIVE),
    `assertNoConflict` (case filer ≠ commissioner), and the canonical
    `assertSheriffTargetable` pipeline: liveness → policy gate → self →
    staff → diplomat → active-sheriff target → jurisdiction → COI.
    `AdminService.setUserRole` now carries a service-level PLATFORM guard —
    ELECTORAL_ADMIN can never mint staff roles even if a route were
    mis-guarded (rank check alone would have allowed MODERATOR grants).

**Phase 1d — jurisdiction engine (PROMPT 04)** ✅ landed
6d. `JurisdictionService` — the canonical resolution layer on the
    existing geo models: `resolveReport` (stored cols; landmark-only
    reports fold via landmark→locality/area), `resolveComment` (parent
    report), `resolveIncident` (caps at ADMIN_AREA — PostGIS
    `incident_locations` pins are never selected: the privacy boundary),
    `resolveUser` (homeLocality chain → verified-country fallback),
    `resolveTarget`/`snapshot` (audit-grade: chain + smallest node +
    resolvedVia + missing links). `applicableCommissions` returns
    smallest-first covering commissions (LOCALITY<AREA<COUNTRY) via the
    bounded `ancestorAreaIds` walk — first entry is the primary handler,
    rest are escalations. `overlappingCommissions` detects co-held turf
    (both-directions subtree/ancestor relation). `routeCase` resolves +
    routes a moderation case, unrouted flag for cross-jurisdiction cases.
    Wider-commission COI bypass is structural: every invariant in
    `assertSheriffTargetable` is user-keyed, not node-keyed.

**Phase 1e — electoral authority granularization (PROMPT 05)** ✅ landed
6e. The `election.manage`/`commission.manage` composites were split into
    granular permissions: `election.create|candidate|monitor|tally|
    dispute|certify|cancel|force_cancel|recall` + `commission.issue|
    suspend|revoke`. `election.force_cancel` is the global-tier
    differentiator — PLATFORM/SUPER only; ELECTORAL_ADMIN can cancel an
    open election but can never force-cancel a frozen TALLYING/CHALLENGED
    tally (cancel() splits open vs post-freeze phases). Every admin op
    now takes `actor: {id, role}` and asserts its own permission —
    holding the role grants the tier, but each route still checks its
    specific capability server-side.
    Second-reviewer rule: `governance.secondReviewer.required`
    (PlatformConfig bool, default off) makes `certify`,
    `decideChallenge` and commission `REVOKE` require a countersigning
    `reviewerId` — a different ACTIVE electoral-tier admin who must not
    be the election's `createdById` / commission's `appointedById`
    (the manager can never review their own result). The reviewer is
    recorded in the audit metadata. Electoral self-grant remains closed:
    `setUserRole` is PLATFORM-guarded at service level; ballots and
    frozen tallies have no update path (results can't be silently
    rewritten — certify refuses on snapshot↔recount drift).
    Live-verified: revoke without reviewer → 403, self-reviewer → 403,
    appointer-as-reviewer → 403, electoral+super countersign → REVOKED,
    terminal-state transition → 409.

**Phase 2 — sheriff operations** ✅ landed
7. `SheriffService`: `queue` (routeCase-scoped open cases — each row
   carries the covering commission, jurisdiction snapshot, primary
   commission, and a self-filed conflict flag), `act` (route → smallest
   covering OWN commission → SHERIFF_ACTION_KINDS whitelist
   [NOTE/WARNING/ESCALATION/CONTENT_REMOVAL/VISIBILITY_RESTRICTION/
   ACCOUNT_RESTRICTION — account sanctions stay staff-tier] →
   assertSheriffTargetable → takeAction + SheriffAction link in ONE
   transaction via takeAction's optional tx param), `reverse`
   (SHERIFF_OVERSIGHT: marks link, reopens case, compensating
   REINSTATEMENT/NOTE, audits, notifies the holder), `myActions`,
   `oversight` ledger, `accountability` stats. INCIDENT cases run the
   non-user invariants only (no targetable account). Live-verified end
   to end: file→route→act→link→reverse→accountability.

**Phase 2b — commission tenure (PROMPT 06)** ✅ landed
8. Tenure fields on SheriffCommission: suspendedById/At/Reason,
   resignedAt/Reason, isCaretaker, caretakerJustification,
   followUpElectionId. `CommissionsService`: `resign` (holder-only;
   RESIGNED + electoral notified for succession) and
   `appointCaretaker` (PLATFORM-tier only, justification required,
   term hard-capped to governance.caretakerTermDays=30d, publicly
   flagged via isCaretaker in jurisdictions). `appoint` overlap check
   tightened to one-ACTIVE-per-user + DB-level partial unique index
   `sheriff_commissions_one_active_per_user` (status='ACTIVE').
   Succession: `certify` expires caretakers on the elected node and
   records followUpElectionId; `schedule` links a caretaker's
   followUpElectionId when an election covers its node; the sweep's
   `warnCaretakerFollowUps` alarms electoral admins when a caretaker
   nears expiry without a successor (governance.caretakerFollowUpWarnDays=14).
   Live-verified: electoral→403 on caretaker route, thin justification
   →400, 90d ask→30d cap, resign→instant authority loss.

**Phase 2c — election management engine (PROMPT 07)** ✅ landed
8b. `CommunityElection` gained the full design surface: name,
   description, votingMethod (PLURALITY default), minParticipation
   quorum, tieBreak (EARLIEST_CANDIDACY/OLDEST_ACCOUNT),
   per-election termDays + challengeWindowHours, voterRules /
   candidateRules JSON eligibility overrides (tighten-only vs global
   floors), publishedAt/publishedById, challengesCloseAt (derived
   votingClose + window). `schedule` creates an UNPUBLISHED draft —
   the sweep only advances published elections (draft gating at the
   phase-transition query) — and refuses a conflicting non-terminal
   election on the same office+node (findFirst over ACTIVE-covering
   statuses). `publish` stamps publishedAt/publishedById, audits,
   announces to followers (OutboxEvent fan-out via
   NotificationDispatchService, idempotent event keys); double-publish
   409s. `amend` is permitted while SCHEDULED only, validates the
   merged config, audits `governance.election_amended` with the exact
   changed keys, and notifies followers once published — the charter
   forbids silent rule changes. `challenge` enforces the per-election
   window; `certify` honors quorum (minParticipation), per-election
   termDays, and deterministic tie-breaks. Note: DTO patches are read
   via `!== undefined` (class instances define every declared field —
   `in` is unreliable). Live-verified: draft→conflict 409→publish→
   amend (audited keys)→double-publish 409→cancel; audit trail
   scheduled→published→amended→cancelled.

**Phase 3 — surfaces** ✅ landed (web + admin)
9. Admin app `/governance` panel (ELECTORAL): elections table with
   publish / amend / certify / cancel + per-election candidate
   disqualify drawer; challenge queue with decide modal; commission
   registry with appoint / suspend / revoke (+ PLATFORM-only caretaker
   modal); sheriff oversight ledger with reverse. ELECTORAL_ADMIN is
   admitted to the console shell but every other nav role set still
   excludes it — Governance is the only surface it sees.
10. Web community pages: `/elections` (status filters + the member's
    own-jurisdiction commissions and open elections via users/me
    countryId/homeLocalityId), `/elections/[id]` (public rulebook,
    nominate/withdraw, ballot pick + cast, tally challenge inside the
    window, certified winners), `/sheriff` console (commission card,
    scoped queue with conflict-flagged self-filed cases, act modal on
    the whitelisted kinds, public ledger + reversal rate, resign),
    profile sheriff record on `/u/[handle]` via the new public
    `GET governance/sheriff/users/:userId/record` (commissions + geo
    names) — caretakers flagged publicly. accountability() is now
    public-read for transparency. Mobile (Flutter) parity remains a
    follow-up workstream.

**Phase 3b — formal commissioning + succession (PROMPT 11)** ✅ landed
9b. `issueFromElection` (inside the certification tx) re-verifies every
    gate at mint time: ACCEPTED winning candidacy of this election,
    election-validated node, `winners ≤ seats`, candidate still
    eligible (ACTIVE account, USER role, no live ALL_WRITE
    restriction), no conflicting active appointment — a same-node
    ACTIVE commission is SUPERSEDED (renewal), a cross-node one skips
    the winner — and caller-resolved term bounds. Skips are audited
    (`governance.commission_issued`) and a skipped winner triggers
    `governance.succession_required` + an electoral-admin alarm — a
    certified seat can never silently sit vacant. Each row carries the
    **public appointment record**: `commissionRef` (`OI-C-{election}-
    {user}`), `certificationRef` (= the election's `resultRef`), term
    bounds, jurisdiction, and status — surfaced via `record`, `mine`,
    jurisdictions, and the admin registry.
10. `finishCommissionEnd` is the single end-of-commission ritual —
    invoked by resign, revoke, and sweep expiry (supersession is a
    same-holder renewal and needs none): the
    commission's still-open cases are handed back to the jurisdiction
    queue (`pendingCaseIds` audited), `governance.commission_ended` is
    written, the holder is notified (authority dies with the status
    flip — `activeCommissions` is evaluated fresh per call), and when
    no live election or other active commission covers the node the
    succession workflow fires (`governance.succession_required` +
    electoral notify) — the constitutional "no vacant seat" rule.
    Caretaker rule enforced in `act`: caretaker commissions cannot
    issue `ACCOUNT_RESTRICTION` — permanent administrative sanctions
    are reserved for elected sheriffs (and filtered from the web act
    modal). Live-verified: resign → RESIGNED + audit trio → holder
    notified → vacant seat → succession alarm; `mine` →
    `isSheriff:false` instantly.

**Phase 3c — Sheriff Command dashboard (PROMPT 12)** ✅ landed
9c. Web `/sheriff` rebuilt as a tabbed command workspace: Overview
    (real counts — a bounded route-scan buckets covered cases by status;
    escalations + open appeals measured against the covered set),
    Queue (reason/status/target filters over ContentReportReason +
    ModerationCaseStatus), case detail (content preview, policy-stamped
    action history, appeal status — appellant bodies stay confidential,
    staff actors anonymized), Appeals, Announcements, Activity (ledger
    grouped by kind), Commission (appointment record + accountability).
    New endpoints: `sheriff/overview|cases/:id|appeals|announcements`
    (GET+POST) + queue filters. Every endpoint resolves through
    `activeCommissions` — suspended/revoked/expired commissions 403
    instantly (live-verified on all four routes).
10. `CommunityAnnouncement` — a notice issued under a commission's
    node by its holder, always `issuedBy: 'community_sheriff'` +
    commissionRef publicly. Coverage is structural (COUNTRY ⊇ AREA ⊇
    LOCALITY); `jurisdictions` surfaces live notices to the community
    and the elections page renders them labelled "Community Sheriff".
    Audited (`governance.announcement_posted`); optional ≤30d expiry;
    multi-commission holders must name the issuing office.

**Phase 3d — sheriff case management (PROMPT 13)** ✅ landed
10a. `ModerationCaseSource` on `ModerationCase` (`REPORT` default /
    `REFERRAL` / `OBSERVATION` / `DISPUTE` / `AUTOMATION`) stamps how a
    case entered the queue. `ModerationService.openCase` is the single
    intake primitive — dedupes on (targetType, targetId) among
    OPEN/TRIAGED, bumps priority on escalated-reason intakes — used by
    `fileReport` (REPORT), the sheriff path, and available to staff
    referrals and detection jobs.
10b. `POST /v1/governance/sheriff/cases` — sheriff-initiated case
    opening (OBSERVATION/DISPUTE only; other sources keep their own
    pipelines). Fresh checks at open time: ACTIVE commission →
    `jurisdiction.snapshot` resolves the target's geo (missing → 404)
    → `applicableCommissions` must contain one of the caller's
    commissions (uncovered → 403). The filing rides the same
    ContentReport rail, dedupe attaches rather than forks, and
    `governance.case_opened` audits source + jurisdiction node.
10c. COI refinement — `assertNoConflict` and the queue's conflict flag
    fire only on `source=REPORT` cases the sheriff filed personally;
    a sheriff's own ex-officio OBSERVATION/DISPUTE case stays
    actionable (official act, not grievance). All action-time
    invariants (`assertSheriffTargetable`) apply unchanged to
    sheriff-opened cases — verified live: act on a staff-authored
    target 403s correctly.
10d. Web queue gains a source filter, source chips, and an
    "Open case" modal (observation/dispute, target + reason + grounds).

**Phase 3e — graduated enforcement (PROMPT 14)** ✅ landed
11a. The action whitelist maps to the five-level ladder
    (`SHERIFF_ENFORCEMENT_LEVELS`): L1 NOTE → L2 WARNING →
    L3 VISIBILITY_RESTRICTION/CONTENT_REMOVAL → L4
    ACCOUNT_RESTRICTION (community-scoped) → L5 ESCALATION
    (administrative referral). Levels surface in the act UI.
11b. `CommunityRestriction` — the jurisdiction-scoped restriction
    model the spec demanded instead of platform UserRestriction:
    user, commission, jurisdiction node, restricted action,
    start, mandatory expiry (≤30d cap), reason, case link,
    revocation. `takeAction` writes it when the caller passes
    `communityRestriction` scope; sheriffs can never touch
    `user_restrictions`.
11c. Enforcement lives in `assertNotRestricted(prisma, user, kind,
    geo)` — write ops pass the geo they land in (intel create/publish,
    report+incident comments, reactions, clips, live starts; messaging
    stays global). A restriction fires ONLY when the write is inside
    the restricted node (COUNTRY match / ADMIN_AREA subtree via
    ancestor walk / LOCALITY match) — activity elsewhere unaffected.
11d. Duration guardrails: expiresAt required + ≤30d cap for sheriff
    restrictions; nothing auto-extends. Reversal and REINSTATEMENT
    revoke matching rows.
11e. Rate limiting: `SHERIFF_RATE_LIMIT` (25 actions/60min per
    commission, ledger-counted incl. reversed) trips → 429 +
    `governance.rate_limit_exceeded` audit + electoral-admin alarm —
    the suspicious-mass-enforcement detector.
11f. Branding: every page head now carries the full brand lockup
    (mark + wordmark); a mobile topbar holds the brand when the nav
    rail collapses; the admin console gets the same brand header and
    collapses to a topbar under 860px.

**Phase 3f — community moderation appeals (PROMPT 15)** ✅ landed
12a. The existing Appeal rail is extended — no duplicate infra.
    `appealRef` (OI-A-XXXXXXXX) mints at filing; only the affected
    account may appeal an action; one live appeal per action.
    `moderation.appeal_filed` audits the ref + case linkage.
12b. AppealStatus is now the five review outcomes: UPHELD /
    OVERTURNED / MODIFIED / RETURNED_FOR_REVIEW / ESCALATED (+ OPEN
    pending). Migration remaps APPROVED→OVERTURNED, REJECTED→UPHELD.
12c. Independence is structural at decide time: the appealed
    action's officer (staff OR sheriff) can never decide it, nobody
    decides their own appeal, and the sheriff `act` pipeline pauses
    enforcement on an appellant while their appeal against that
    officer is OPEN — the anti-retaliation brake.
12d. Outcome effects reuse existing mechanisms: OVERTURNED lifts
    platform restrictions + revokes community restrictions +
    reactivates + marks the sheriff link reversed (the
    ModerationAction record itself is never touched); MODIFIED
    revokes only the case's scoped restrictions; RETURNED_FOR_REVIEW
    reopens the case; ESCALATED bumps it to staff priority.
    `moderation.appeal_decided` audits outcome + ref; the appellant
    is notified.
12e. Transparency surfaces: `GET moderation/appeals/mine` returns
    ref, original action + policy keys, status, reviewer, decision
    + explanation for the appellant only. The admin queue shows ref,
    officer, sheriff badge and a five-outcome decision modal; the
    sheriff view shows refs + outcomes for their jurisdiction
    (bodies stay confidential). Web `/appeals` is the member-facing
    file-and-track surface, linked from Settings.

**Phase 3g — accountability, misconduct and recall (PROMPT 16)** ✅ landed
13a. Complaints — `SheriffComplaint` (ref OI-K-XXXXXXXX, complainant,
    commission + jurisdiction snapshot, nine published categories,
    description, confidential evidence, status, reviewer, decision).
    Members file via `POST governance/complaints` (never against
    their own commission); `GET complaints/mine` tracks their trail.
13b. Investigation — the accused sees the allegation + their response
    channel only (`GET sheriff/complaints`): complainant identity and
    evidence stay reviewer-side. `POST admin/complaints/:id/claim`
    is structurally barred for both parties; `request-response`
    opens a one-shot accused reply (`sheriff/complaints/:id/respond`);
    `decide` lands SUBSTANTIATED / DISMISSED / ESCALATED with note,
    notification, and electoral-admin escalation on non-dismissals.
13c. Recall — `RecallPetition` (ref OI-P-XXXXXXXX) opens against an
    ACTIVE, non-caretaker, other-holder commission; threshold +
    window freeze at creation from charter config
    (`governance.recallPetitionThreshold|Days`, default 25 / 21d).
    Initiator auto-signs; each signer clears the shared voter floor
    (`GovernanceService.assertVoterFloor`); the accused can't sign.
    At threshold the petition self-schedules the ONLY source of
    `ElectionKind.RECALL` elections — born published, voting opens
    after `recallVotingOpenDelayHours`; under threshold at window
    close the sweep lapses it. `voterRules.allowCreatorVote` is set
    so the community initiator isn't admin-recused.
13d. Recall voting reuses the confidential ballot rail verbatim —
    `ElectionBallot.choice` RECALL/RETAIN, receipts + recount count
    choices; `certify` on a passing recall runs `finishCommissionEnd`
    on the petition's commission (case handback, audit, succession
    alarm) and mints nothing; RETAIN leaves the commission standing
    and the petition COMPLETES either way. Removal is never
    administrative — the ballot decides.
13e. Suspension review — `POST admin/commissions/:id/review-suspension`:
    an oversight-tier reviewer other than the suspender decides
    REINSTATED (authority restored, term permitting) or UPHELD;
    the suspension itself (reason + audit + instant permission
    revocation + notification) rides the existing suspend rail.
13f. Surfaces — web `/elections` carries the petition register
    (sign buttons), complaint + recall modals on community-sheriff
    rows, RECALL badges and the RECALL/RETAIN ballot on the election
    page; the sheriff console Commission tab shows complaints
    against the holder with the respond channel; the admin
    governance panel gained the complaint queue (claim / request
    response / five-field case file / decide) and the suspension
    review modal on SUSPENDED rows.

**Phase 3h — public profiles & transparency (PROMPT 17)** ✅ landed
14a. Live badge derivation — `badge` is computed per commission at
    read time (ACTIVE+non-caretaker → ELECTED, ACTIVE+caretaker →
    CARETAKER, anything else → null), never stored — badges expire
    the instant the appointment ends. `SheriffBadge` is its own
    chip family (`.oi-chip--sheriff`, flag icon / clock icon for
    caretaker), distinct from verified/diplomat/staff treatments.
14b. `record()` is the public profile payload — holder identity +
    avatar, live badge, jurisdiction, term dates, the electing
    `electionRef` + certified date, the holder's public candidacy
    `statement`, and the commission's published community
    announcements (counted per commission). Unknown users 404.
14c. `accountability()` is the performance aggregate surface —
    cases handled/resolved, avg response time (case open → first
    action), appeals filed against the commission's actions, appeals
    upheld, decisions overturned, reversal rate. All derived from
    the existing ledgers — complaint details, evidence and
    complainant identity never enter the payload, and no metric
    rewards raw enforcement volume.
14d. `jurisdictions()` is the community governance page payload —
    serving sheriffs (badge, holder, term dates), open elections,
    `petitions` live on the node, and certified `results` (REGULAR
    elections carry winner handles; RECALL elections carry the
    choice tally + the recalled/retained sheriff). `listPetitions`
    accepts `?nodeId=` so the register can be queried standalone.
14e. Surfaces — `/sheriff/users/[id]` is the public sheriff profile
    (commissions, accountability aggregates, election links,
    statements, announcements); `/community` is the jurisdiction
    governance page (`?country=&adminArea=&locality=`): serving
    sheriffs, open elections, the live petition register, certified
    results, announcements. `/u/[handle]` upgrades the sheriff chip
    to `SheriffBadge` → profile link; `/elections` rows gain badges
    + a "Your community" link; Community joins the nav rail.
14f. Mobile header fix — the feed's custom top bar brand now uses
    `.oi-page-head__brand`, which yields to the shell mobile topbar
    below 1024px; previously the brand rendered twice stacked.

**Phase 3i — Electoral Command & overrides (PROMPT 18)** ✅ landed
15a. The admin Governance page is now the Electoral Command surface:
    kind badges (REGULAR/RECALL), live Monitor during VOTING, expanded
    per-election windows + voter/candidate rules (voter eligibility),
    resultRef column, the recall-petition register (ELECTORAL), the
    override register, electoral-admin management (PLATFORM), and the
    governance.* audit history — all ELECTORAL-gated routes.
15b. Route protection is real now: the admin shell gates each pathname
    against its NAV role set, so a signed-in staffer can't visit an
    out-of-scope surface by URL; a role-locked root redirects to the
    operator's first permitted section (ELECTORAL lands on /governance).
15c. `election.override` is a new PLATFORM+SUPER-only permission —
    ELECTORAL_ADMIN can never void an election (service-level
    requirePerm, not just the route guard).
15d. `POST governance/admin/elections/:id/override` (PLATFORM) voids an
    election at any phase incl. CERTIFIED — minted commissions revoke
    through finishCommissionEnd (handback + succession alarm), open
    challenges close rejected. The election record is never rewritten:
    status → OVERRIDDEN but certifiedAt/resultRef/tally/ballots stay.
15e. `ElectionOverride` is the intervention record — OI-V-XXXXXXXX ref,
    initiating admin, reason, charter policyRef (required), previous
    and new state snapshots, timestamp — plus the
    `governance.election_overridden` audit + follower/electoral alarms.
    `GET overrides` and `GET audit` are ELECTORAL-readable for
    transparency without global powers.
15f. Electoral-admin lifecycle rides existing rails — appointment/
    revocation via admin/users/:id/role (PLATFORM), compromised-account
    suspension via admin/users/:id/status; the Command page manages the
    ELECTORAL_ADMIN roster directly.
15g. Access matrix verified live: USER 403 everywhere incl. sheriffs;
    ELECTORAL 200 on command reads but 403 on override/charter/users;
    PLATFORM overrides SCHEDULED→OVERRIDDEN and CERTIFIED→OVERRIDDEN
    (resultRef preserved) — OI-V-1A92A0E8, OI-V-BDE2CF85 on dev.

**Phase 3j — AI assistance + governance notification substrate (PROMPT 19)** ✅ landed
16a. Every GOVERNANCE notification now rides the transactional outbox:
    services emit `governance.*` events inside the state-change
    transaction; OutboxRelayService.onGovernance fans out by declared
    audience (followers / users / electoral_admins / platform_admins /
    commissioners) through NotificationDispatchService — per-kind
    prefs, quiet-hours defer, DIGEST batching and per-user dedupe keys
    all apply downstream. Direct dispatch.notify calls are gone from
    the governance services; commissioner fan-out resolves case geo via
    JurisdictionService.snapshot and refuses to run without a resolved
    country (a bare query would reach every ACTIVE commission).
16b. Event coverage: election publish/amend/cancel/override, nomination
    and voting open, voting closed, certification + recall certify,
    commission issued/suspended/revoked/ended, case opened (covering
    sheriffs, reporter excluded, identity withheld), appeals, recall
    petitions qualified/lapsed, complaints lifecycle, challenge +
    disqualification notices, admin alarms (rate-limit brake, vacant
    seat, substantiated complaint, caretaker without successor),
    charter amendment proposed/decided.
16c. GovernanceAssistantService — the CONNECT integration. Sheriff
    tools (case brief: categorize/evidence/duplicates/charter
    provisions/conflicts/escalation; notice drafts; community health)
    and electoral tools (election brief: activity + missing config +
    voting signals + challenges + certification checklist; candidacy
    summaries; announcement drafts) are advisory only — every payload
    is marked advisory, requiresHumanDecision, preparedBy
    GOVERNANCE_AI_ASSISTANT.
16d. Authority separation is structural: sheriff tools resolve the
    exact caller + an ACTIVE commission covering the case's jurisdiction
    before reading anything — CONNECT adjacency to a sheriff confers
    nothing; electoral tools require the ELECTORAL role at the route
    and again in the service. The assistant contains no certify,
    disqualify or decide path — spec asserts zero state writes beyond
    the audit row.
16e. Attribution: every assistant call writes an `ai.*` audit row
    (ai.case_brief_prepared, ai.election_brief_prepared, …) keyed to
    the requesting user + commission — AI-prepared material is always
    traceable to the human who asked for it.

**Phase 3k — security & integrity audit (PROMPT 20)** ✅ landed

17. `governance/security-audit.spec.ts` — 24 consolidated audit-invariant
    specs: certify/vote/challenge status matrices (certification is
    one-way from TALLYING only; ballots land only while VOTING is open;
    challenges live only in TALLYING), RECALL structural lock
    (`schedule()` never writes `kind`), and restriction auto-expiry
    pinned as query predicates (`liftedAt`/`revokedAt`/`startsAt`/
    `expiresAt` — expiry cannot silently regress).
17a. **F-1 fixed**: receipt verification returned `candidacyId`/
    `recallChoice` — a receipt was proof of HOW someone voted (coercion
    / vote-selling vector). Now inclusion-only (`{counted, castAt}`);
    the Prisma select no longer loads the choice; web receipt modal
    updated.
17b. Full re-verification: role-separation matrix (9 staff roles
    immune, self, diplomats, sheriffs, jurisdiction fail-closed),
    privilege-escalation vectors (commission spoof/reuse, hierarchical
    grants, no client-hinted jurisdiction), electoral integrity
    (one-ballot unique index, structural anonymity, digest recount,
    override preserves resultRef), moderation (kind whitelist, geo
    restrictions, appeal independence, reversal, COI, rate limit).
17c. Live access matrix re-run on the dev stack — every tier returns
    the expected 401/403/200 across petitions/audit/override/appeals/
    users/certify/role-grant.
17d. Deliverable: `docs/GOVERNANCE_SECURITY_AUDIT.md` — findings, test
    report, regression results, migration report (39 applied, none
    required by the audit), authorization matrix, outstanding issues,
    remediation plan. Verdict: no unresolved critical findings.

**Phase 3l — production deployment (PROMPT 21)** ✅ landed

18. Rollout gate: `GOVERNANCE_ENABLED` (default OFF in production) —
    `GovernanceFlagGuard` 404s every `/governance/**` route and the
    sweep refuses to tick when off. `governance.pilot.countries`
    (PlatformConfig, country UUIDs) confines creation paths — election
    scheduling and caretaker appointment — to the enabled pilot set;
    downstream objects are confined transitively.
18a. Operational monitoring: `GovernanceMonitoringService.overview()` +
    `GET governance/admin/monitoring` (SHERIFF_OVERSIGHT) — phase
    distribution, stalled transitions (>5min past due = dead-sweep
    signal), certification latency, commission expiries + caretakers
    without successors, integrity signals (rate-limit trips,
    auto-cancels, overrides, >50%-in-last-hour participation spikes),
    appeals/complaints queue depth, outbox pending/retry/dead-lettered,
    governance audit volume, live gate state.
18b. DB hardening: `audit_logs(action, created_at)` index migration
    (40th). Seeds already refuse production via hard guard; the first
    Electoral Admin is provisioned by hierarchical role grant, never
    seeded.
18c. Deliverable: `docs/GOVERNANCE_DEPLOYMENT.md` — env config,
    migration sequence, background-service mechanics, monitoring
    guide, admin operating manual, charter reference, API docs,
    pilot checklist, rollback plan, readiness report. Pilot lifecycle
    remains open per the prompt — module is deploy-ready, complete
    only after a live pilot passes the §8 checklist.

**Phase 4 — hardening**
11. Recall elections, anomaly signals, observability dashboards,
    governance section in admin security logs (`governance.*` actions
    are already namespaced into the existing filter pattern).

**Invariants under test** (jest, like existing module specs): sheriff
can't act out-of-jurisdiction / on staff / on diplomats / on self /
beyond the action subset / after revocation; one ballot per voter;
certify requires valid tally; electoral admin reaches no admin surface
beyond `ELECTORAL`; regression — all existing 170 tests stay green.

**Nothing existing is modified in behavior**: role grants, moderation
pipeline, appeals, diplomatic access, restrictions, notifications all
keep working exactly as today — governance composes on top.
