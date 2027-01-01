# Community Governance — Production Deployment

Scope: the `/api/v1/governance/**` surface — elections, commissions,
sheriff moderation, accountability, charter, notification substrate,
monitoring. Audience: deploy engineer + governance operator.

This document is the operational companion to
`GOVERNANCE_ARCHITECTURE.md` (design) and `GOVERNANCE_SECURITY_AUDIT.md`
(assurance). Pilot rollout is mandatory: **governance ships OFF in
production and is activated country-by-country.**

---

## 1. Environment configuration

| Variable | Default (prod) | Purpose |
|---|---|---|
| `GOVERNANCE_ENABLED` | `false` in production, `true` in development | Master switch — OFF = every `/governance/**` route 404s and the sweep does not tick |
| `DATABASE_URL` | — | Postgres 16 + PostGIS (required for geo jurisdiction queries) |
| `REDIS_URL` | — | Rate limiting + notification delivery queues |
| `API_DOCS_ENABLED` | `false` in prod | Swagger at `/api/docs` — governance routes are documented but docs stay off |

Runtime configuration lives in `platform_config` (admin API
`PATCH /admin/config`, every change audited):

| Key | Default | Purpose |
|---|---|---|
| `governance.pilot.countries` | unset → unrestricted | JSON array of country UUIDs. While set and non-empty, election scheduling + caretaker appointment refuse jurisdictions outside the list. **Set this before enabling.** |
| `governance.secondReviewer.required` | `false` | Certification requires an independent electoral countersignature. **Set `true` in production.** |
| `governance.minAccountAgeDays` | `30` | Voter/candidate floor |
| `governance.caretakerTermDays` | `30` | Caretaker commission cap |
| `governance.caretakerFollowUpWarnDays` | `14` | Successor-election alarm lead time |
| `governance.recallPetitionThreshold` / `recallPetitionDays` | `25` / `30` | Recall gate |
| `governance.recallVotingOpenDelayHours` | `24` | Delay between petition qualifying and recall voting |

No seed creates governance accounts — **the first Electoral Admin is
provisioned by an existing SUPER_ADMIN** via the admin panel or
`PATCH /admin/users/:id/role` (audited, hierarchical). Seed scripts refuse
to run under `NODE_ENV=production`/`APP_ENV=production` by hard guard.

---

## 2. Migration sequence

All migrations live in `database/migrations/`, applied via
`npx prisma migrate deploy --schema database/schema.prisma`.

Governance-critical migrations (in order):

1. `*_governance_foundation` — elections, candidacies, commissions
2. `*_secure_ballot` — `election_participations` (unique voter),
   `election_ballots` (no voter column)
3. `*_tally_certification` — `tallySnapshot`, `resultRef`, certifier fields
4. `*_commissioning_succession` — commission lifecycle fields
5. `*_sheriff_command` — `sheriff_actions`, case links
6. `*_community_restrictions` — jurisdiction-scoped restrictions
7. `*_appeal_outcomes`, `*_sheriff_accountability` — appeals, complaints,
   recall petitions
8. `*_election_overrides` — override register (`ElectionOverride`)
9. `*_audit_action_index` — `[action, created_at]` for audit queries

Constraints that carry constitutional weight — verify post-deploy:

- `election_participations @@unique([electionId, voterId])` — one ballot
- `election_ballots` — **no voter column** (structural secrecy)
- `community_elections.kind @default(REGULAR)` — RECALL unreachable via admin
- `recall_signatures @@unique([petitionId, signerId])` — one signature
- `election_overrides` — previous/new state JSON + `policy_ref` (required)

Post-migrate verification:

```bash
npx prisma migrate status --schema database/schema.prisma   # "up to date"
psql $DATABASE_URL -c "\\d election_ballots"                 # confirm no voter_id
```

## 3. Background services

| Service | Tick | Concurrency | Failure posture |
|---|---|---|---|
| `GovernanceSweepService` | 30s `setInterval`, `unref`'d | Single-flight in-process; status-guarded `updateMany` makes cross-replica races impossible (loser gets `count: 0`, no side-effects) | Per-loop try/catch; a failed tick logs and the next tick retries |
| `OutboxRelayService` | interval-driven | Single-flight; `attempts` increments on failure, dead-letters at 10 attempts | Failed deliveries retry with backoff; dedupe keys prevent double-notification |

Sweep responsibilities: `SCHEDULED→NOMINATIONS` (published drafts only),
`NOMINATIONS→VOTING` (auto-CANCELLED with zero accepted candidacies),
`VOTING→TALLYING` (freezes digest-verified tally), commission expiry
(end ritual + succession alarm), caretaker follow-up warnings, petition
lapsing. Every transition is audited and fanned out via outbox.

**Idempotency**: every transition is `updateMany … where status = expected`
— safe to re-run, safe across replicas. No advisory lock needed.

## 4. Monitoring guide

`GET /api/v1/governance/admin/monitoring` — roles `ELECTORAL ∪ MODERATION`
(the `SHERIFF_OVERSIGHT` set). One live snapshot:

| Section | Watch for | Alert-worthy |
|---|---|---|
| `elections.stalled` | past-due transitions >5min | any entry — sweep is dead or blocked |
| `elections.certificationPending` | TALLYING/CHALLENGED age | `awaitingHours` > challengeWindow + 24 |
| `elections.challengesOpen` | dispute load | sustained growth |
| `commissions.expiringIn7d/30d` | succession planning | caretaker + no follow-up |
| `commissions.caretakersWithoutSuccessor` | constitutional alarm | any nonzero |
| `integrity.rateLimitTrips24h` | mass-enforcement attempts | any nonzero → inspect commission |
| `integrity.autoCancelledElections24h` | config failures | any nonzero |
| `integrity.votingParticipationSpikes` | ≥50% of ballots in last hour (≥20) | investigate before certification |
| `appeals.open` + `oldestOpenAgeHours` | review latency | age > 72h |
| `complaints.byStatus` | misconduct pipeline | FILED aging |
| `outbox.pending/retrying/deadLettered` | delivery health | `deadLettered` > 0 or `oldestPendingAgeMinutes` > 15 |
| `audit.governanceActions24h` | activity volume | unexplained spikes or silence during expected activity |
| `gate` | `enabled` + `pilotCountries` | mismatch with rollout plan |

Governance **API errors** surface via the platform's existing request
logging (`requestId` on every error envelope) — correlate by route prefix
`/api/v1/governance/`. The monitoring endpoint covers domain-level health;
HTTP-layer error rates belong to infra observability (logs/APM).

Poll interval: 60s dashboards, 5min alerting.

## 5. Administrative operating manual

### Create an election
`POST /governance/admin/elections` (ELECTORAL) → draft SCHEDULED →
`POST /:id/publish` → sweep advances phases. Amend only while SCHEDULED.

### Appoint an Electoral Admin
SUPER_ADMIN/PLATFORM_ADMIN: `PATCH /admin/users/:id/role {ELECTORAL_ADMIN}`.
Hierarchical — grants must be below own rank. Audited
`security.user_role_changed`.

### Certify results
`POST /governance/admin/elections/:id/certify` — TALLYING only, runs the
7-gate verification report. With `secondReviewer.required=true` pass an
independent reviewer id. Minted commissions issue automatically;
`resultRef` is deterministic.

### Commission lifecycle
- Suspend: `POST /governance/admin/commissions/:id/suspend` (ELECTORAL)
- Revoke: `POST /governance/admin/commissions/:id/revoke` (ELECTORAL)
- Suspension review: `POST .../review-suspension` — **the suspender cannot
  review their own suspension** (independence enforced)
- Caretaker: `POST /governance/admin/commissions/caretaker` — PLATFORM
  only, justification + capped term + mandatory follow-up election

### Recalls
Petitions qualify → recall election auto-schedules (the **only** source of
RECALL elections). Certify a passing recall → commission ends via the
standard end ritual. RETAIN → commission stands, petition completes.

### Misconduct
Complaints queue: `GET governance/admin/complaints` → claim →
`request-response` → decide. Non-dismissals escalate to electoral admins.
Accused sees allegation + respond channel only — never complainant
identity or evidence.

### Compromised accounts
`PATCH /admin/users/:id/status {SUSPENDED}` kills sessions and freezes
all authority (commissions included — they're per-user). Electoral
compromise: also revoke role; inspect `governance.*` audit rows by actor.

### Emergency intervention
`POST /governance/admin/elections/:id/override` (PLATFORM only) — VOIDs
any phase including CERTIFIED; minted commissions revoke; requires
`policyRef`; writes an `ElectionOverride` row with full previous/new
state. **Never rewrites the historical record** — status flips, the
frozen result stays.

## 6. Civic Charter reference

The charter is versioned in `charter_versions` + `charter_articles`,
served at `GET /governance/charter` (public read, PLATFORM write).
Articles carry `policyRef` keys — those keys gate:
`sheriff.moderate` (required ACTIVE policies), caretaker rules (Article XV),
recall mechanics (petition thresholds), complaint categories, and every
override (`policyRef` is a mandatory field — an intervention must cite
its constitutional basis). Publish/deprecate flows are audited; retired
policies fail closed (`requireActivePolicies` refuses enforcement).

## 7. API documentation

With `API_DOCS_ENABLED=true` the full surface is at `/api/docs` (Swagger):
tags `governance`, `governance-admin`. Member/sheriff surface under
`/api/v1/governance/*`; command surface under `/api/v1/governance/admin/*`;
public election reads on `/governance/elections` + `/governance/charter`.

## 8. Pilot rollout checklist

1. ☐ `npx prisma migrate deploy` — all migrations applied
2. ☐ `GOVERNANCE_ENABLED=false` deployed first (verify `/governance/*` → 404)
3. ☐ Set `governance.pilot.countries` = `[<pilot country UUID>]`
4. ☐ Set `governance.secondReviewer.required = true`
5. ☐ Provision pilot Electoral Admin (existing staff account promoted —
      never a seed account)
6. ☐ `GOVERNANCE_ENABLED=true` — surface live, confined to pilot
7. ☐ Run a test election end-to-end: schedule → publish → nominate →
      vote → tally freeze → verify report → certify → commission minted
8. ☐ Exercise moderation: report → case → sheriff act → appeal →
      independent decision → restriction expiry
9. ☐ Exercise recall: petition → threshold → recall election → certify
10. ☐ Review monitoring daily for the pilot period; check outbox health,
     stalled transitions, certification latency, integrity signals
11. ☐ Security sign-off: re-run the access matrix (anon/USER/sheriff/
    MODERATOR/ELECTORAL/PLATFORM) against production
12. ☐ Expand `governance.pilot.countries` per jurisdiction only after
    the pilot completes cleanly; remove the key entirely for full rollout

## 9. Rollback plan

| Scenario | Action |
|---|---|
| Governance misbehaves | `GOVERNANCE_ENABLED=false` + redeploy — surface 404s, sweep halts, DB records are untouched and safe to resume later |
| Pilot jurisdiction problem | Narrow `governance.pilot.countries` — creation paths refuse outside the remaining set; existing commissions/elections continue their lifecycle (the gate bounds *creation*, not running processes) |
| Bad election outcome | Override VOID (PLATFORM) — documented, audited, non-destructive |
| Bad release | Roll back deploy; migrations are additive/index-only — `migrate resolve` marks the index migration rolled back only if the index is dropped manually |
| Data corruption | `scripts/restore-db.sh <dump>` — restores into a scratch DB first, `--promote` swaps live after verification |

## 10. Production-readiness report

| Gate | Status |
|---|---|
| Migrations | ✅ 40 applied incl. audit-action index; constraints verified at rest |
| Constraints/indexes | ✅ one-ballot unique, voter-less ballots, geo+status indexes, outbox index |
| Background services | ✅ single-flight, status-guarded, idempotent, dead-lettered retries |
| Feature flag | ✅ `GOVERNANCE_ENABLED` — off-by-default in prod, verified 404 live |
| Pilot boundary | ✅ `governance.pilot.countries` — creation-path confinement, verified live both directions |
| Monitoring | ✅ `/governance/admin/monitoring` — all 10 prompt sections covered |
| Backup/recovery | ✅ dumps + SHA-256 manifests + scratch-restore verify (existing scripts) |
| Audit retention | ✅ append-only `audit_logs`; governance actions namespaced `governance.*`/`ai.*`; no retention machinery — archive strategy in §outstanding |
| Seed safety | ✅ hard production refusal in both seeds; no fake admin accounts |
| Security audit | ✅ `GOVERNANCE_SECURITY_AUDIT.md` — no unresolved critical findings |
| Tests | ✅ 529/529 (34 suites), tsc clean across apps |
| Pilot lifecycle | ⏳ **pending** — module is deploy-ready, not declared complete until the §8 checklist passes on a live pilot |
