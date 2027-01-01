# Intelligence API — `GET /v1/data/*`

Commercial, anonymized access to the Our Intel public intelligence network.
Every request requires an `X-Api-Key` header tied to a verified organization.

## Authentication

```
X-Api-Key: oi_live_<prefix><secret>
```

Keys are minted under **Pro → org → API keys** (`POST /v1/pro/orgs/:id/api-keys`).
The plaintext secret is returned exactly once; only its SHA-256 is stored.
Keys carry explicit `scopes`, a per-minute rate cap (`ratePerMin`) and a daily
quota (`dailyQuota`). Revocation is immediate (`DELETE .../api-keys/:keyId`).

## Scopes

| Scope | Unlocks |
|---|---|
| `intel:read` | `GET /v1/data/intel` |
| `geo:read` | `GET /v1/data/geo/summary` |
| `incidents:read` | `GET /v1/data/incidents` |
| `stats:read` | `GET /v1/data/categories/stats` |
| `history:read` | `GET /v1/data/history` |
| `export` | bulk export via dashboard `GET /v1/pro/orgs/:id/export` |

A request for a scope the key lacks returns `403 FORBIDDEN` and is logged.

## Endpoints

All list endpoints are cursor-paginated (`?cursor=<id>&limit=<n>`) and accept
the shared geo filter `countryId | adminAreaId | localityId` plus `from`/`to`
ISO dates.

### `GET /v1/data/intel`
Anonymized intel feed. Each item: `ref`, `title`, `excerpt`, `type`,
`verificationStatus`, `category`/`subcategory` (keys), `geo` (country /
adminArea / locality **names only**), `mediaCount`, `confirmations`, `views`,
`publishedAt`, `updatedAt`. Optional `category`, `verification` (csv),
`keywords` filters.

### `GET /v1/data/geo/summary`
Aggregated counts per admin area / locality for a geo scope: report totals
broken down by verification status and category.

### `GET /v1/data/incidents`
Published incidents with report counts, verification mix, severity and
latest-activity timestamps.

### `GET /v1/data/categories/stats`
Per-category totals with verification-status breakdowns over an optional
window.

### `GET /v1/data/history?days=<n>`
Day-bucketed report/verified counts — historical intelligence for trend work.

## Privacy contract (non-negotiable)

- **Never** contributor identity — no `authorId`, handle, profile or contact
  field appears in any projection or export.
- **Never** coordinates — geo is expressed as named administrative entities
  only. Restricted/approximate coordinates stay server-side.
- **Never** non-public intel — retrieval is hardwired to `visibility=PUBLIC`
  + lifecycle `PUBLISHED | UPDATED | CORRECTED`.
- **Never** raw evidence — media is represented as counts, not URLs.
- Access logging (`api_usage_logs`) records endpoint, status and latency per
  key — orgs can audit their own usage via `GET /v1/pro/orgs/:id/usage`.

## Rate limiting & quotas

Per-key sliding-window limiters in Redis:
- `ratePerMin` → `429` once exceeded (verified: 60/min cap throttles).
- `dailyQuota` → `429` per UTC day.
Throttled and denied calls are still written to the usage log.

## Billing

`org_subscriptions` tracks plan (`FREE`/`PRO`/`ENTERPRISE`), status,
`monthlyQuota` and `billingExternalId` — the seam for Stripe/invoice
integration. Enforcement today: key-level quotas; plan-level enforcement is a
future flag.
