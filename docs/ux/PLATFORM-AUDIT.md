# Platform-Wide UI/UX Audit — Our Intel

Companion to `DEFECT-REGISTER.md`. Covers architecture findings, component
inventory, backend integration gaps, web/mobile parity, design-system
consistency, and the prioritized repair roadmap.

---

## 1. Architecture summary

| App | Stack | Design inputs | Auth |
|---|---|---|---|
| `apps/web` (:3000) | Next.js 15.5 App Router, client-heavy | `packages/ui` styles + `globals.css`, CSS vars from `design-tokens` | `oi_token` localStorage → Bearer |
| `apps/admin` (:3100) | Next.js 15.5, all client components | Same `packages/ui` + own `components/ui.tsx` | `oi_admin_token`, staff-role gate in `Shell` |
| `apps/mobile` | Flutter, Material 3 | Generated `tokens.dart` + `design_system/` (glass, motion, components) | `AuthState` |
| `apps/api` (:3001) | NestJS + Prisma, URI versioning `/api/v1` | — | JWT, staff roles guard |

**Component sharing**: web and mobile use **separate implementations** of
the same design language. The single source of truth is
`packages/design-tokens/src/tokens.json` → generates CSS custom
properties (web/admin) and `tokens.dart` (mobile). `packages/ui` ships
React primitives consumed by web + admin; mobile reimplements the same
primitives in `design_system/components.dart` + `glass.dart`. No shared
widget code — parity is enforced by the token contract, not by code reuse.

## 2. Component inventory

**`packages/ui` (React, shared by web + admin)** — 24 primitives + theme:
ThemeProvider, ToastProvider, EmptyState, glass classes
(`.oi-glass--{primary,secondary,floating,ambient}`), ambient background,
oi-btn/input/card/stat/table/modal/sheet/toast/badge/chip/spin families,
feed components (`.oi-feed-*`, `oi-feed-avatar`), map chrome classes,
page-head scaffold. Brand mark duplicated by hand between
`components/logo.tsx` (web) and `components/shell.tsx` (admin) — noted in
code comment "kept in sync manually".

**`apps/web/components/`** — 15: shell (nav rail + topbar + bottom tabs),
screen-stub (page scaffold — badly named, it is the real scaffold),
logo, variant-img, net-status, quick-actions FAB, notifications bell,
map view wrapper, onboarding wizard, celebrate overlay, chat/comment
pieces, identity/verification widgets.

**`apps/admin/components/`** — `ui.tsx` (Btn, Input, Card, Stat, Table,
Td, Empty, Select), `shell.tsx` (rail + topnav + role gates +
SignIn/Restricted surfaces), `rep/{config,read,review}.tsx` (reputation
sub-panels — deepest surface in the console).

**`apps/mobile/lib/design_system/`** — 7 files: `tokens.dart` (generated,
dark + light palettes), `theme.dart` (both `AppTheme.dark()`/`light()`
wired, `ThemeMode.dark` pinned), `glass.dart` (GlassPanel 4 variants),
`motion.dart` (duration/easing tokens + reduce-motion), `components.dart`
(ScreenScaffold, EmptyView, chips, tiles), `plain.dart` (friendly error
copy), `showcase.dart` (widget gallery).

**Screens**: web ~35 routes under `(app)`; admin 19 panel routes; mobile
14 files / ~26 screens (secondary.dart alone holds 12: Search,
SearchResults, Missions, Watchlist, Trends, LiveDiscovery,
Notifications, Messages, Collections, LiveRoom, AiAssistant,
TopicReports).

## 3. Backend integration gap report

| Surface | Gap | Severity |
|---|---|---|
| `/v1/messaging` (conversations CRUD) | **Zero client integration.** Web `/messages` = scaffold + EmptyState; mobile `MessagesScreen` = static EmptyView. Nav entry advertises a dead surface on both platforms | HIGH — either integrate or hide the nav entry |
| Mobile feature surface | No screens for: marketplace, connect/agents, elections/community, charter, digest, memory, pro, developers, collaborations | By design or gap — needs product call; document in NAVIGATION.md |
| Mobile LiveRoom | Status + chat + replay only; realtime media transport pending `livekit_client` (eval in `docs/LIVE-PROVIDER-EVALUATION.md`) | Known, documented |
| `/v1/verification/reviews` | Was 500 for all staff — inline `@Query` type (fixed `dbe68ce`) | ✅ fixed |
| Web → API | 3 dead call sites (missing `/v1`, wrong route shape) | ✅ fixed `8ffc1c5` |
| Dev telemetry | Same-origin `/api/*` unproxied in dev → 404s | ✅ fixed `8ffc1c5` |

Cross-check method: generated server route map (497 routes from
`@Controller` + method decorators) vs 226 web + 78 admin + mobile call
literals. All remaining client calls resolve; mobile surface verified
clean (earlier "unmatched" were template-literal artifacts).

## 4. Web / mobile differences report

| Area | Web | Mobile | Verdict |
|---|---|---|---|
| Theme | Dark-first `data-oi-theme`, resolves system, user override | `ThemeMode.dark` pinned; light palette generated but unreachable ("override arrives with settings") | Gap — mobile ignores system light mode |
| Basemap | OSM raster (post-CARTO fix) | Same OSM swap applied | Parity ✅ |
| Composer geo | Search + browse + recents + draft mirror | Same + recents via SharedPreferences + offline publish queue | Mobile ahead (offline queue) |
| Collections | Full CRUD + members + refresh rules | Read-only list (just wired) | Partial parity — mobile lacks create/manage |
| Messages | Stub | Stub | Both stubbed — dead surface |
| Live | Discovery + room + go-live flow | Discovery + room (no publish flow, no media transport) | Partial |
| Nav | Rail → topbar+bottom-tabs responsive | Bottom nav | Parity in structure |
| Feed | Full card system | Feed equivalents in home.dart | Parity |

## 5. Design-system consistency report

**Language**: "Atmospheric Intelligence" (documented in
`docs/design/ATMOSPHERIC-INTELLIGENCE.md`) — layered glass over ambient
light fields, dark-first palette `#090D14/#111824/#182333`, accent
`#39A7FF`/`#54D6C8`, Inter, 8pt spacing scale, 6/10/14/20 radii,
80–640ms motion tokens.

**Consistency verdict: strong** — single token source generates both
platforms' constants; glass variants map 1:1 (web `.oi-glass--*` ↔
`GlassPanel(variant:)`); semantic palettes (verification, incident,
category) generated identically.

**Deviations found (all fixed or registered)**:
- Hardcoded dark hexes on page-surface rules (`.ai-*`, `.pro-*`,
  `.live-card*`) — tokenized. Remaining hardcodes only on
  permanently-dark video surfaces — legitimate.
- `.oi-input` missing `width` — sizing fell to UA `size` attr.
- Translucent `glass-solid-floating` used for a results list requiring
  opacity — variant misuse, now solid.
- Admin `Shell` re-implements brand/Chrome inline rather than consuming
  `packages/ui` classes — works, but drift risk; consolidate on
  primitives in a future pass (LOW).

**Theming footgun**: platform is dark-first; headless/light rendering
revealed every dark-authored hardcode. Light mode is a first-class
supported theme on web — any future hardcode must be checked in both.

## 6. Prioritized implementation roadmap

**P0 — shipped** (`723e6d6`, `77ba8b7`, `8c2c285`, `bfc56ad`, `9811d03`,
`c59972d`, `bc4493b`, `8ffc1c5`, `dbe68ce` + this commit):
report-publish geo normalization, composer search race + overlay +
draft mirror, `@Type`/`CursorQueryDto` param coercion, CARTO→OSM
basemap, profile crash, admin AuthProvider, 3 dead integrations,
header duplication, FAB/CTA overlap, light-mode token sweeps, mobile
composer parity + real collections, perf (Turbopack, pg_trgm GIN,
pathOf LRU, Spotlight exclusion).

**P1 — next**:
1. **Messaging**: integrate `/v1/messaging` on web + mobile, or remove
   nav entries until built. Largest dead surface.
2. Admin cosmetics: incidents status-select width, media PENDING
   preview placeholder, users-search input width.
3. Mobile theme: expose the generated light palette behind a settings
   toggle (theme.dart already builds it).

**P2**:
4. Dark basemap: choose keyed provider (Mapbox/CARTO keyed/Jawg —
   options tabled in `docs/MAP-PROVIDERS.md`).
5. Mobile parity decision: marketplace/connect/elections — build or
   formally scope out in `docs/ux/NAVIGATION.md`.
6. Admin `Shell`: consume `packages/ui` primitives instead of inline
   chrome; drop hand-synced brand mark.

**P3**:
7. Mobile LiveRoom realtime transport (livekit eval conclusion).
8. Mobile collections create/manage parity.
9. Rename `ScreenStub` → `ScreenScaffold` (name lies about its role).

## 7. Audit caveats

- Screenshots were headless Chromium at 390×844 (mobile) and 1440×900
  (admin); Flutter screens audited from source (no emulator run).
- `data-oi-theme` defaults dark but resolves system — most captures are
  light-theme; dark-theme spot-checks on 6 key pages confirmed parity.
- Seed data noise (1×1 red media, "untitled" elections) is test data,
  not defects.
