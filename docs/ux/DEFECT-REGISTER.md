# UI/UX Defect Register — Platform-Wide Audit

Audited: web (`apps/web`), admin (`apps/admin`), mobile (`apps/mobile`),
API (`apps/api`), shared design system (`packages/ui`, `packages/design-tokens`).

Method: authenticated headless-browser screenshots of all 35 web nav
destinations and all 19 admin surfaces, server route map (497 routes)
diffed against every client API-call literal, static defect-class scans
(z-index, overflow, hardcoded colors, dead controls, placeholders),
live API probing, and Flutter source review.

Severity scale:
- **CRITICAL** — blocks a core task or makes UI unusable
- **HIGH** — seriously impairs usability
- **MEDIUM** — inconsistent or confusing experience
- **LOW** — minor visual refinement

Status legend: ✅ shipped (commit ref) · 🟡 partial · ⬜ open

---

## CRITICAL

| # | Screen / component | Platform | Defect | Root cause | Repro | Fix | Backend? | Regression? |
|---|---|---|---|---|---|---|---|---|
| C1 | `/profile` | web | White error screen on every mount | `loadIdentity` declared after early `return`s; the mount `useEffect` closed over a TDZ binding | Open `/profile` → `Cannot access 'loadIdentity' before initialization` | Hoisted `loadIdentity` above early returns | No | ✅ `c59972d` — spec covers mount path |
| C2 | Entire admin console | admin | Blank page for every operator, all routes | `AuthProvider` exported from `lib/auth` but **never mounted** in `providers.tsx`; `useAuth()` fell back to default ctx `loading: true` → infinite `oi-spin` | Open any `:3100` page → blank | Mounted `AuthProvider` inside `Providers` | No | ✅ `dbe68ce` — verified all 19 panels render |
| C3 | Report composer → publish | web + mobile + agents | Landmark/locality geo picks could never publish; Continue stayed disabled | Publish requires `countryId`, but picking a locality/landmark only set that level's id; web `canNext` ignored `landmarkId` entirely | Pick "Lekki Lagoon" (LANDMARK) → Continue dead; even manual API drafts failed at publish | Server-side `normalizeGeo()` backfills ancestor ids from deepest pick in `create`, `createDraft`, `updateDraft`, `publish`; `canNext` accepts any geo level on both clients | Yes | ✅ `723e6d6` (web+API) `dbe68ce` (mobile gate) — live-verified `OI-2027-0010` published from landmark-only pick; new spec added |

## HIGH

| # | Screen / component | Platform | Defect | Root cause | Repro | Fix | Backend? | Regression? |
|---|---|---|---|---|---|---|---|---|
| H1 | Geo search autocomplete | web | Results showed stale earlier query (e.g. "lekki" → Lesotho/Lebanon/Leh) | Debounced fetch had no out-of-order guard; slower earlier response overwrote newer hits | Type "lekki" quickly → wrong country list | Sequence-token guard discards stale responses | No | ✅ `723e6d6` |
| H2 | Geo search autocomplete | mobile | Same stale-response race | Same missing guard in `_scheduleGeoSearch` | Same | `_geoSeq` guard | No | ✅ `dbe68ce` |
| H3 | Query params — 9 controllers | API (all clients) | `limit=30` and similar → `400 Validation failed` (e.g. `/live` page) | 28 `@IsInt` props lacked `@Type(() => Number)`; global pipe doesn't implicitly convert | `/v1/live?limit=30` → 400 | `@Type(() => Number)` added surgically (implicit conversion rejected — silently corrupts boolean params) | Yes | ✅ `c59972d` — verified 200 + `abc` still 400 |
| H4 | Admin verification queue | API → admin | `GET /v1/verification/reviews` → 500, queue unreachable | `@Query() q: {status?, limit?}` inline structural type bypassed ValidationPipe → `take: "50"` string → Prisma throw | Admin → Verification queue → "An unexpected error occurred" | `ReviewQueueQueryDto extends CursorQueryDto` + `@IsEnum(ReviewStatus) status` | Yes | ✅ `dbe68ce` — 200 w/ 23 items, `abc` → 400 |
| H5 | All map surfaces | web + mobile | Black map — "API KEY REQUIRED" watermark tiles | CARTO ended keyless `basemaps.cartocdn.com` access | Open `/map` → black tiles | Default `TILE_URL` → OSM raster in 4 web pages + 2 Flutter screens; `NEXT_PUBLIC_MAP_TILE_URL` override preserved; `docs/MAP-PROVIDERS.md` updated | No | ✅ `bfc56ad` — verified tiles render |
| H6 | connect/agents detail, connect/ai, live/new | web | Three API calls could never resolve — features silently dead | `/connect/agents/{id}/identity` and `/connect/providers/{key}/provision` missing `/v1` prefix; `/v1/geography/{type}/{id}/representative-point` vs actual `?localityId=` query route | Found via server-route diff (226 web calls vs 497 server routes) | Corrected paths to real routes | No | ✅ `8ffc1c5` |
| H7 | Around + Routes location pickers | web | Picker popover slid **under the sticky `oi-around-bar`** on scroll — bar controls (corridor slider) physically intercepted taps on the search input | In-flow panel `z-index: 29` below sticky bar `z-index: 30`; scroll moved the panel under the bar | Both pickers converted to portaled `Anchored` layers (`--oi-z-popover` 350) — escape the stacking context by construction; verified: input stays tappable after 300px scroll | No | ✅ this commit — playwright-verified pre/post |

## MEDIUM

| # | Screen / component | Platform | Defect | Root cause | Fix | Status |
|---|---|---|---|---|---|---|
| M1 | Composer geo hit-list | web | Translucent overlay — text bled through into garbled overlap; unbounded list covered form + footer | `glass-solid-floating` + no max-height + no dismiss | Opaque surface, max-h + scroll, outside-tap/Escape dismiss | ✅ `723e6d6` |
| M2 | Composer inputs | web | Search/datetime rendered ~55% width, clipped | `.oi-input` has no `width` — `size` attr default | `width:100%` in composer scope; `.oi-row` inputs share flex space | ✅ `723e6d6` |
| M3 | Composer drafts | web | Geo picks never reached localStorage draft — restored drafts lost location | `applyGeoHit` + 4 browse `Select` handlers bypassed `mirrorLocal` | Route all through `mirrorLocal` | ✅ `723e6d6` |
| M4 | Composer geo UX | web | Dead ends: no "no matches" state; browse picker hidden while typing | `!geoQuery` gate hid picker; no searching state | Searching → no-match states + picker always reachable + locked-Continue hint | ✅ `723e6d6` |
| M5 | "When did this happen?" | web | `datetime-local` opens calendar sheet on mobile even when choosing time | Single combined control | Split into `type="date"` + `type="time"`; time-only fills today; clearing date resets both | ✅ `77ba8b7` |
| M6 | Mobile topbar | web | Feed actions (search/bell/avatar) rendered twice — topbar + page-head | `display:none` placed before later `display:flex` (same specificity, later wins) | Moved media rule after base rule; audited all adjacent sticky bars | ✅ `9811d03` |
| M7 | Quick-actions FAB | web | ⚡ FAB sat on composer's primary Continue CTA | FAB hides only on `/clips` | Also hides on `/report` | ✅ `c59972d` |
| M8 | AI, Pro, Live card pages | web | Washed-out text in light mode — invisible white input text in Pro form | Hardcoded dark-theme hex on `.ai-*`/`.pro-*`/`.live-card*` rules | Tokenized page-surface rules; video-room surfaces intentionally left dark | ✅ `c59972d`, `8ffc1c5` |
| M9 | Collections | mobile | Hardcoded fake tiles ("Saved reports" ×3, "Lagos election watch" ×12) + wrong tap destination | Never wired to API | Real `GET /v1/collections` list w/ loading/error/empty states | ✅ this commit |
| M10 | Marketplace page | web | Illegal page exports (`Stars`, `ListingTile`, types) broke Turbopack typegen | Shared components exported from `page.tsx` | Extracted to `marketplace/shared.tsx`, 3 importers updated | ✅ `77ba8b7` |
| M11 | Incident status select | admin | "DEVELOPING" clipped to "DEVELOPIN" in row select | Fixed narrow select width | ⬜ open — widen select or use `min-width` |
| M12 | Mobile messages | both | `/v1/messaging` backend fully built, zero client integration — nav item leads to static empty state on both platforms | Integration never built | ⬜ open — see Backend Gap Report |
| M13 | Geo autocomplete — all 6 surfaces | web | Six pages each reinvented the suggestion list: no keyboard nav, no loading/empty/error states on 4 of 6, inline lists pushed content and bled through glass | No shared component and **no anchored-overlay primitive existed** — Select is native | New `Anchored` primitive in `@our-intel/ui` (portal → body, collision-aware flip, visualViewport-tracked, outside-tap/Escape) + shared `GeoSuggest` combobox (debounce, seq-guard, combobox ARIA, keyboard nav, 44px rows, kind badges). All 6 surfaces converted | ✅ this commit — verified live on all surfaces mobile+desktop |
| M14 | Around anchor pick | web | COUNTRY picks were sent as `adminAreaId` → silently wrong/near-empty scope; LANDMARK unsupported | `/v1/map/around` only accepts `localityId`/`adminAreaId`/`lat,lng` | COUNTRY + LANDMARK resolve via `representative-point` → lat/lng anchor | ✅ this commit |
| M15 | Composer geo suggestions | mobile | No searching/empty/error states — list silently appeared/vanished; `dense` tiles ~40px under touch floor | States never implemented | Searching/empty/"couldn't search" rows, 44px+ tiles, kind labels (CITY/REGION/COUNTRY/PLACE) | ✅ this commit — flutter analyze clean |

## LOW

| # | Screen / component | Platform | Defect | Fix | Status |
|---|---|---|---|---|---|
| L1 | Connect approvals | web | "expires expired" label | Guard the expiry formatter | ✅ `c59972d` |
| L2 | Community head | web | Title rendered "Governance — —" | `nodeOf` returned truthy `'—'`; return `null` | ✅ `c59972d` |
| L3 | Digest cards | web | Titles rendered link-blue | `.oi-card-title` got explicit text token | ✅ `bc4493b` |
| L4 | Map chrome | web | `.map-controls` held 320px when collapsed → collided with `.map-search` at 390px | Collapsed `width:auto` + mobile stacks | ✅ `bc4493b` |
| L5 | Notification titles | API | Raw enum `FALSE_OR_RETRACTED` shown to users | Humanized via label map in outbox relay | ✅ `bc4493b` |
| L6 | Telemetry | dev-only | `POST /api/v1/telemetry` 404 spam + dev-overlay error count | `/api/*` → `NEXT_PUBLIC_API_URL` rewrite in `next.config.ts` (prod proxy contract preserved) | ✅ `8ffc1c5` |
| L7 | Outbox relay | API | `label(unknown)` broke `nest` tsc rebuild (masked by ts-jest) | `String(s)` coercion | ✅ `dbe68ce` |
| L8 | Admin media table | admin | PENDING image row shows broken-image icon instead of placeholder | ⬜ open — render kind icon while `status != READY` |
| L9 | Admin users search | admin | Placeholder "Search handle / email / n…" clipped | ⬜ open — input min-width |
| L10 | Basemap theme | web + mobile | OSM default is light-styled vs dark-first brand | ⬜ open — needs keyed dark provider (options in `docs/MAP-PROVIDERS.md`) |

## Non-defects confirmed (checked, ruled out)

- Feed's solid red media blocks = 1×1 seed PNGs — test data.
- `toast.toast(...)` in charter page is correct (`useToast()` → `{toast}`).
- All web `<button>` elements have handlers (one multiline-JSX grep false positive).
- z-index scale coherent: token layers (10–400) vs in-page layers (1–95) don't collide.
- `.live-room-*`, `.clip-*` hardcoded whites sit on permanently-dark video surfaces — correct in both themes.
- Admin `Suspend` salmon button = `kind="danger"` token, readable in both themes.
