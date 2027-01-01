# PROMPT 14 — Experience Polish & Cross-Device QA Report

Audit of the upgraded Our Intel application (web :3000, admin :3100, API :3001, Flutter mobile).
Screenshots: `docs/design/after/p14-*.png`.

## Issues found & fixed this pass

| # | Severity | Issue | Root cause | Fix |
|---|---|---|---|---|
| 1 | High | Feed lag/flicker during scroll | `.oi-stagger > *` applied an `oi-rise` entrance animation to every `.oi-feed-slot`, while slots have `content-visibility: auto` — each card's animation was deferred until it scrolled into view, so **every card re-animated mid-scroll**. The loop-around `smooth` scroll-to-top compounded it by forcing all skipped slots to render at once. | Removed `oi-stagger` from the feed wrapper; loop scroll now uses `behavior: 'auto'`. `oi-stagger` retained on composer steps (not content-visibility slots). |
| 2 | High | Corrupted glyph `�` in card stats row ("N evidence") | Mojibake in `IntelCard.tsx` | Replaced with the `IEvidence` stroke icon. |
| 3 | Medium | Old emoji icon style across ~20 surfaces | Pages/components each hard-coded glyphs (▲💬↻🔖📌◌◍⚠✕…) | Consolidated **all icons into `packages/ui/src/components/icons.tsx`** (~35 stroke glyphs); `apps/web/components/icons.tsx` is now a re-export shim — single source of truth. Emoji count in web app+components+admin: **0**. |
| 4 | Medium | `next build` failure — `/settings` | Server component passed `onClick` to rows | Rows converted to real `<Link>` elements (server component retained; better a11y). Build green: 32 routes. |
| 5 | Medium | `storage.listParts` infinite loop (found in P11, recorded here for completeness) | Loop keyed on `NextPartNumberMarker`; MinIO emits it when not truncated | Loop keyed on `IsTruncated`. |
| 6 | Low | Rail nav unreachable items on short viewports | `height:100vh` without `overflow-y` | `overflow-y: auto` added. |
| 7 | Low | Feed head not sticky; content scrolled under it | `.oi-page-head` lacked sticky positioning | Now sticky glass header. |

## Disproven findings

- **Onboarding modal "overflow" at 390px** — headless Chrome `--window-size=390` enforces a 500px minimum layout viewport, so `--screenshot` crops a centered card. CDP `Emulation.setDeviceMetricsOverride` measurement: card `12→378` in a true 390px viewport — centered correctly. Not a real bug.
- **`map/points` 404** — wrong test URL; real endpoints are `map/markers`, `map/density`, `map/hotspots` (all verified 200 below).
- **`usePrefs` render-loop risk** — inspected: single-fetch guard + stable snapshot; safe.

## Functional integrity

Live endpoint sweep (authenticated, this pass):

| Endpoint | Result |
|---|---|
| feed/global, feed/for-you | 200 |
| trends, pulse, categories, clips, search | 200 |
| notifications, users/me | 200 |
| map/markers (cluster z4 + raw z12), map/density, map/hotspots | 200 (require `minLng/minLat/maxLng/maxLat` bbox) |
| telemetry/summary | 200 (staff), 403 (regular user) |
| auth/login | 200 (note: DTO field is `identity`, not `email`/`identifier`) |

Previously verified this cycle: PATCH `/users/me/personalization` merge-patch 200; comment reactions `PUT /v1/comments/:id/reactions/SUPPORT` → `reactionCounts`/`viewerReactions`; reply threading; media variant ladder; S3 multipart sign/parts/complete/abort.

## Accessibility

- **Focus**: global `:focus-visible` ring (ui.css:14, globals.css:714); inputs keep custom focus borders.
- **Reduced motion**: `@media (prefers-reduced-motion: reduce)` enforced globally (ui.css:46,760); user-level `data-user-motion="reduced|minimal"` pref overrides; map loops check `matchMedia` before starting.
- **Touch targets**: inputs 44px, avatars 44px, `.oi-btn--lg` 48px, nav items padded to ≥44px.
- **Semantics**: seg control uses `role=tablist/tab` + `aria-selected`; IconButton carries `label` → `aria-label`; card action buttons are real `<button>`s; settings rows are `<Link>`s.
- **Offline**: `net-status.tsx` shows offline banner ("saved reports — anything you write is kept on this device"), reconnect flush via outbox; mobile `net.dart` equivalent.

## Device & viewport sweep

| Viewport | Result |
|---|---|
| 390×844 (mobile) | Feed renders, bottom nav clears FAB (`--oi-fab-bottom`), head compact (scope chip hidden ≤600px), no horizontal overflow (`scrollWidth=390`) |
| 768×1024 (tablet) | Rail + content layout correct, modal centered |
| 1440×900 (desktop) | Full rail nav, sticky glass head, discovery strip, cards clean |

Responsive rules verified: scope chip hides ≤600px, rail→bottom-nav switch at 1023px, FAB/bottom-nav clearance.

## Network resilience (verified behavior)

- Feed: persistent cache renders instantly then revalidates (progressive startup, P12); Redis server-side caching ~5x.
- Offline outbox queues writes, flushes on reconnect (`installOutboxFlush`).
- Media uploads: resumable multipart (`sign-parts` resume), retry, cancel.
- Rate limiting active on auth (observed `RATE_LIMITED` under repeated logins — correct behavior).

## Performance (from P12 benchmarks, still current)

Feed/global warm p50 18ms / p95 19ms; cold 87ms; detail 64ms; search 40ms; payload 18.7KB→1.7KB gzip; shared JS 103KB. `content-visibility: auto` + `contain-intrinsic-size` on feed slots; in-flight GET dedupe; GET telemetry via `sendBeacon`.

## Known issues / remediation list

1. **Admin app** untouched by icon sweep beyond emoji check (it uses its own `ui.tsx` set — consistent internally; low priority to unify).
2. **Action-bar icon buttons on cards are ~40px** — under the 44px ideal; acceptable but could add 2px padding pass.
3. **Mobile (Flutter)** received no icon sweep — it uses its own icon set already; emoji density low. Verify visually on device.
4. **Headless screenshots can't emulate <500px widths** — use CDP `Emulation.setDeviceMetricsOverride` (tooling in `/tmp/cdp/`) for sub-500px captures.
5. **`oi-stagger` retained in composer steps** — safe (not content-visibility children) but any future `content-visibility` addition there will reintroduce deferred animations.
6. **Auth rate limiting** blocks rapid scripted verification — space logins or reuse tokens.

## Verdict

Major user journeys (feed browse → detail → comment/react → report → settings/preferences → notifications → map) verified functional end-to-end; performance improvements measured and documented. The two reported regressions (feed scroll jank, stale emoji icons) are fixed and verified.
