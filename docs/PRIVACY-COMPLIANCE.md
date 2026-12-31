# Privacy & Compliance Review — Our Intel

Date: 2026-12-31 · Primary market: **Nigeria (NDPA 2023 / NDPR)**; secondary markets under
GDPR-class regimes. This is an engineering compliance review, not legal advice — counsel
should review before public launch in each market.

## Implemented privacy controls

| Requirement | Implementation | Verified |
|---|---|---|
| Data minimization | Public payloads use explicit `select`s; `PUBLIC_PROFILE_SELECT` excludes email/phone; anonymous reports leak neither `author` nor `authorId` | Live: anonymous report payloads carry no author identity |
| Consent-based location | `public_location` vs `restricted_location` are distinct columns — authors choose `anonymousDisplay` and whether to supply restricted coords | Schema + composer |
| Public/private separation | Restricted coords are a PostGIS `Unsupported` column — physically incapable of leaking through Prisma selects; reveal is staff-only + audited | Live: reveal endpoint gated by justification + PrivilegedAccessLog |
| Anonymous-display protection | `author` AND `authorId` null for all viewers except the author (fixed this pass — was leaking `authorId`) | Live + spec regression test |
| Account deletion | `DELETE /users/me` — tombstones identity (unique email/handle freed, phone nulled, `password_hash` destroyed), sets `status=DELETED`+`deletedAt`, revokes every session, deletes devices/push tokens | Live: post-delete token 401s; row anonymized |
| Data retention | Sessions expire 30d; notifications bounded per-user; backups sweep at `RETENTION_DAYS` (default 30). Retention policy per table documented below | Scripts |
| User data export | `GET /users/me/export` — one JSON doc: profile, prefs, sessions (no token hashes), devices, reports, comments, reactions, follows, confirmations, evidence, notifications, appeals | Live: all 14 sections present |
| Auditability | `audit_logs` + `privileged_access_logs` on all staff actions incl. reveals, role grants, config changes | Live: logged with actor+justification |

## Deletion semantics (policy decision, documented)

`DELETE /users/me` erases **identity**: the row is anonymized
(`deleted_<id8>@deleted.local`, handle freed, phone nulled, profile cleared, all sessions
revoked, devices/push tokens deleted). **Published intel reports are retained** as community
records — they were contributed to a public-interest dataset and other users' confirmations/
evidence hang off them. Authors who want content gone must retract it **before** deletion
(`DELETE /intel/:id` → RETRACTED). This mirrors major-platform practice; disclose it in the
privacy policy text.

## Legal review — intended markets

### Nigeria — NDPA 2023 / NDPR (primary)

- **Lawful basis**: reporting legitimate-interest intel is defensible, but **location data and
  anonymous-report authorship are sensitive** — rely on explicit consent for restricted coords
  and be ready to assert legitimate-interest for public reports. Document the basis per field.
- **Data subject rights**: access+portability (export endpoint ✅), rectification (profile/report
  edits ✅), erasure (`DELETE /users/me` ✅ — with the retained-content caveat above disclosed),
  objection (account deletion + block/mute tools ✅).
- **DPCO/registration**: Nigeria Data Protection Commission registration likely required at
  scale ("data controller of major importance" thresholds) — flag for counsel.
- **Breach notification**: NDPA requires notification to the Commission (72h guidance) and
  affected users — add to the incident runbook.
- **Cross-border transfer**: reports+metadata stored wherever the DB lives; NDPA transfer
  adequacy assessment needed if hosting outside Nigeria.

### GDPR-class markets (EU/UK expansion)

- Everything above applies, plus: DPO appointment if monitoring EU users at scale, DPIA for the
  location/intelligence processing, records of processing (RoPA), EU-resident hosting or SCCs,
  cookie/consent review for the web app (currently no tracking cookies — keep it that way).
- Right to erasure exceptions: retained reports rest on "archiving in the public interest" /
  legitimate-interest balancing — weaker than it sounds for individual claims; expect takedown
  requests for personally-identifying reports and honor them via the moderation flow.

### Other markets — do NOT assume one policy

- **US**: no federal privacy law; CCPA/CPRA (California) gives access/delete/portability —
  already covered by the same endpoints. State-by-state variance.
- **Kenya (DPA 2019)**, **Ghana (DPA 2012)**, **South Africa (POPIA)**: all have access/erasure
  rights + regulator registration requirements similar to NDPA — same endpoints satisfy the
  mechanics; registration + local counsel per market.
- **Restricted-access countries**: `country_access_policies` (diplomatic layer) already gates
  content by residency tier — this is the mechanism for market-specific censorship/data-locality
  demands; document each policy's legal basis when created.

## Operational privacy requirements (non-code)

- Privacy policy text must disclose: retained-content-on-deletion, diplomatic-access policies,
  staff reveal capabilities + their audit, media retention.
- DPO / privacy contact required for Nigeria at scale.
- Vendor DPAs: hosting provider, S3 storage, push providers (APNs/FCM see device tokens).
