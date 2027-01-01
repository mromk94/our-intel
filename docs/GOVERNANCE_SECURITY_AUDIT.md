# Community Governance — Security & Integrity Audit

Date: 2027-02-01 · Scope: `apps/api/src/modules/governance` (all nine services), the
`assertNotRestricted` enforcement path, role/permission guardrails, and every
governance route under `/api/v1/governance/**` + `/api/v1/admin/**`.
Method: full code-path review, 24 new audit-invariant specs
(`governance/security-audit.spec.ts`), the entire existing spec corpus
re-mapped to the audit checklist, and a live access-matrix pass against the
running dev stack (Postgres 16 + PostGIS, Redis 7).

---

## 1. Security findings

### F-1 — Receipt verification leaked ballot choice (MEDIUM → RESOLVED)

`GET governance/elections/:id/receipt` returned `candidacyId` and
`recallChoice` alongside `counted`. Possession of the one-time receipt code
was therefore **proof of how someone voted** — a coercion and vote-selling
vector: a buyer could demand the receipt and cryptographically confirm the
vote they paid for.

Receipts now prove *inclusion only* — `{ counted: true, castAt }`. The Prisma
`select` no longer loads `candidacyId`/`recallChoice` (defense in depth: the
choice never enters the service layer). The web receipt modal updated to
match. Pinned by `security-audit.spec.ts` ("inclusion-only") and the updated
receipt spec in `elections.service.spec.ts`.

*Note on the trade-off:* voters can no longer confirm ballot *content* via
the receipt — only that their ballot is in the tally set. That is the correct
posture: content-verifiability for the individual is supplied by the tally
digest + recount machinery; content-*disclosure* by receipt is the
coercion vector.

### F-2 — Outbox fan-out geo-guard (resolved in P19, re-verified)

The relay refuses `commissioners` fan-out when no country resolves — a bare
query would have reached every ACTIVE commission platform-wide. Re-verified
live during this audit window: a nationless-target case produced zero
deliveries; an NG-resident report notified the NG commission only, reporter
excluded.

### Findings matrix — all other invariants verified clean

| # | Invariant | Enforcement point | Result |
|---|---|---|---|
| 1 | Sheriff cannot moderate staff (all 9 roles) | `assertSheriffTargetable` — `role !== 'USER'` refuse | ✅ spec'd (`it.each` all 9 roles) |
| 2 | Sheriff cannot moderate self | no-self rule | ✅ spec'd |
| 3 | Sheriff cannot moderate diplomats | `residencyLevel === 'DIPLOMAT'` refuse | ✅ spec'd |
| 4 | Sheriff cannot moderate sheriffs | active-commission-holder refuse | ✅ spec'd |
| 5 | Sheriff cannot moderate outside jurisdiction | `nodeCovers` + fail-closed resolution | ✅ spec'd + live |
| 6 | Electoral Admin cannot reach unrelated surfaces | `ELECTORAL` role set; guard denials on MODERATION/TRUST_SAFETY/GEOGRAPHY/VERIFICATION/PLATFORM/STAFF_READ | ✅ spec'd + live |
| 7 | Direct API access (anon) | auth guard → 401 | ✅ live |
| 8 | Role manipulation | `setUserRole` hierarchical — can't grant ≥ own rank; ELECTORAL_ADMIN/MODERATOR → 403 | ✅ spec'd + live |
| 9 | Commission spoofing | `act()`/`openCase()` resolve covering commissions server-side, matched on `c.userId === userId` | ✅ spec'd |
| 10 | Expired commission reuse | `applicableCommissions` filters `status:'ACTIVE'` + term-window | ✅ spec'd |
| 11 | Suspended/revoked commission reuse | same ACTIVE filter | ✅ spec'd + live |
| 12 | Cross-user access | appeal officer-exclusion, foreign-commission refusal, participation-scoped challenges | ✅ spec'd |
| 13 | Jurisdiction spoofing | `JurisdictionService` resolves from DB geo only — no client hints exist in any DTO | ✅ spec'd |
| 14 | Admin endpoint access | `@Roles` sets on every governance-admin route | ✅ spec'd + live |
| 15 | Unauthorized certification | `election.certify` perm + TALLYING-only + status matrix | ✅ spec'd + live |

---

## 2. Test report

New artifact: **`src/modules/governance/security-audit.spec.ts`** — 24 specs
pinning invariants not previously asserted:

- **Certify status matrix** — SCHEDULED/NOMINATIONS/CERTIFIED/CANCELLED/
  OVERRIDDEN all refuse (double-certification = result immutability);
  plain USER → 403.
- **Vote status matrix** — all 7 non-VOTING statuses refuse; zero ballot +
  zero participation writes.
- **Challenge status matrix** — all 6 non-TALLYING statuses refuse.
- **RECALL structural lock** — `schedule()` never writes `kind`; the DB
  default REGULAR is the only possible outcome of the admin path.
- **Receipt inclusion-only** — response shape + query `select` both pinned.
- **Restriction expiry predicates** — `liftedAt: null`, `expiresAt > now`,
  `revokedAt: null`, `startsAt <= now` asserted as query args (auto-expiry
  is a predicate, not a sweep — cannot silently regress).

### Previously-existing coverage re-mapped

| Prompt item | Spec home |
|---|---|
| Role separation (all 9 staff roles, self, diplomats, sheriffs, geo) | `governance.service.spec.ts` |
| Privilege escalation (spoof, reuse, cross-user, hints) | `sheriff.service.spec.ts`, `jurisdiction.service.spec.ts`, `roles.guard.spec.ts` |
| One ballot / no double-vote / anonymity / recount / challenges / quorum / countersign | `elections.service.spec.ts` |
| Cancel tiers + override register + terminal refusal | `elections.service.spec.ts`, `governance.policy.spec.ts` |
| Moderation (kinds, community scope, expiry, appeal independence, reversal, COI, oversight, rate limit) | `sheriff.service.spec.ts`, `admin.service.spec.ts`, `common/restrictions.spec.ts` |
| ELECTORAL scope isolation + hierarchical grants | `roles.guard.spec.ts`, `governance.policy.spec.ts`, `admin.service.spec.ts` |
| Assistant authority boundary (advisory-only, zero state writes) | `governance-assistant.service.spec.ts` |
| Outbox → relay → dispatch delivery + geo-guard | `outbox-relay.service.spec.ts` |

### "Five formerly broad non-USER role checks" — inspected

The PROMPT-01 refactor replaced five broad checks with purpose sets —
verified still correct:

| Site | Set | Verdict |
|---|---|---|
| `intel.service.ts:464` | `CONTENT_STAFF` | ✅ purpose-scoped |
| `clips.service.ts:311` | `CONTENT_STAFF` | ✅ purpose-scoped |
| `media.service.ts:37` | `CONTENT_STAFF` | ✅ purpose-scoped |
| `diplomatic.service.ts:70` | `DIPLOMATIC_COVERAGE` | ✅ purpose-scoped |
| `live.service.ts:258` | `LIVE_STAFF` | ✅ purpose-scoped |

Residual `role !== 'USER'` checks inside governance (`commissions:105`,
`elections:1210/1350/1830`, `assistant:408`) are semantically correct —
staff immunity and commission eligibility, not ambient privilege.

---

## 3. Regression results

```
Test Suites: 32 passed, 32 total
Tests:       515 passed, 515 total      (was 452 pre-audit; +24 audit spec,
                                       + receipt spec update, growth from P19)
tsc --noEmit: api ✅  web ✅  admin ✅
```

No behavior outside governance was touched in this pass; the only production
code change is the `verifyReceipt` response narrowing + its web consumer.

### Live access matrix (dev stack, 2027-02-01)

| Caller | petitions | audit | override | appeals | users | certify | role-grant |
|---|---|---|---|---|---|---|---|
| Anonymous | 401 | — | 401 | — | — | — | — |
| USER member | 403 | 403 | 403 | 403 | 403 | — | — |
| Sheriff (USER + commission) | 403 | 403 | — | 403 | — | 403 | — |
| MODERATOR | 403 | — | 403 | 200 | — | 403 | 403 |
| ELECTORAL_ADMIN | 200 | 200 | 403 | 403 | 403 | — | 403 |
| PLATFORM_ADMIN | — | — | 400* | — | — | — | — |
| SUPER_ADMIN | — | — | — | — | 200 | — | — |

*400 = authorization passed, validation rejected the fake target id —
the correct ordering (guard before body validation on real targets).

---

## 4. Database migration report

`prisma migrate status`: **39 migrations applied, schema up to date.**

This audit required **no new migrations** — every enforcement point verified
is code-level or uses existing schema (the `ElectionBallot` voter-less design,
`ElectionParticipation` unique index, `CommunityRestriction` window columns,
`ElectionOverride` register).

Schema invariants confirmed at rest:
- `election_ballots` — no voter column, no identity FK (structural secrecy)
- `election_participations` — `@@unique([electionId, voterId])` (one ballot)
- `community_elections.kind` — `@default(REGULAR)`; `recallPetitionId @unique`
- `community_restrictions` — `startsAt`/`expiresAt`/`revokedAt` (auto-expiry)
- `election_overrides` — previous/new state JSON + policyRef (never rewrites)

---

## 5. Authorization matrix

| Surface | USER | Sheriff* | MOD | T&S | ELECT | GEO | PLAT | SUPER |
|---|---|---|---|---|---|---|---|---|
| Member: vote/nominate/challenge/sign/report | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Sheriff: cases/act/announce/assist | ✗ | ✅ own jurisdiction | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| Electoral: schedule/publish/amend/disqualify/caretkr | ✗ | ✗ | ✗ | ✗ | ✅ | ✗ | ✅ | ✅ |
| Electoral: certify | ✗ | ✗ | ✗ | ✗ | ✅ (+independent reviewer opt.) | ✗ | ✅ | ✅ |
| Electoral: cancel (open phase) | ✗ | ✗ | ✗ | ✗ | ✅ | ✗ | ✅ | ✅ |
| Force-cancel frozen tally | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ | ✅ |
| Election override (VOID) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ | ✅ |
| Commission suspend/revoke | ✗ | ✗ | ✗ | ✗ | ✅ | ✗ | ✅ | ✅ |
| Complaint decide / suspension review | ✗ | ✗ | ✗ | ✗ | ✅ (non-dismissals) | ✗ | ✅ | ✅ |
| Appeals decide | ✗ | ✗ | ✅ not own action | ✅ | ✗ | ✗ | ✅ | ✅ |
| Sheriff-action reversal (oversight) | ✗ | ✗ | ✅ | ✅ | ✅ | ✗ | ✅ | ✅ |
| Charter write | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ | ✅ |
| User role grants | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✅ < own rank | ✅ any |
| `sheriff.moderate` permission | only via ACTIVE commission — **no role grants it** | | | | | | | |

*Sheriff = USER role holding an ACTIVE, in-term, non-suspended commission
covering the target's jurisdiction. Commissioner status confers nothing
outside `sheriff.*` surfaces.

---

## 6. Outstanding issues

1. **Second-reviewer countersignature is config-gated**
   (`governance.secondReviewer.required`). When unset, a single electoral
   admin can certify. Recommend `true` in production config.
2. **Dev fixtures** — recall thresholds/min-age were lowered for testing
   (`minAccountAgeDays=0`, `recallPetitionThreshold=2`,
   `recallVotingOpenDelayHours=0`). Restore before production-like testing.
3. **Receipt UX** — the post-fix receipt no longer lets a voter confirm
   their *own* recorded choice; mitigated by public tally + receipt
   inclusion + recount digest. Documented, accepted.
4. **AI assistant** — advisory-only by construction; payloads are
   deterministic templating, not an LLM. If a real model is wired later,
   the no-state-write invariant must stay enforced (spec asserts it).

## 7. Remediation plan

| Item | Status |
|---|---|
| Receipt inclusion-only proof (F-1) | ✅ Fixed this pass — service, spec, web |
| 24 audit-invariant specs | ✅ Added |
| Full regression re-run | ✅ 515/515 |
| Set `governance.secondReviewer.required=true` in prod config | ⏳ deployment action |
| Restore dev recall/voter-floor config to production defaults | ⏳ deployment action |
| Periodic re-audit on governance surface changes | 🔁 standing recommendation — `security-audit.spec.ts` is the living artifact |
| External anchoring of `tallyDigest` (transparency log) | 📋 future hardening, not blocking |

**Verdict:** no unresolved critical security or election-integrity
vulnerabilities. The governance surface is production-ready subject to the
two deployment-config actions above.
