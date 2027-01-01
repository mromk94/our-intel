# Motion System — Atmospheric Intelligence Design

Reusable motion language for Our Intel 2.0. Source of truth:
`packages/design-tokens/src/tokens.json` → `motion.duration`, `motion.easing`,
`motion.named`. Emitted to CSS as `--oi-motion-*` (tokens.css) and to Dart as
`AppMotion` + `AppCurves` (`apps/mobile/lib/design_system/`).

## 1. Duration classes

| Token | ms | Use |
|---|---|---|
| `instant` | 80 | press feedback, toggles |
| `fast` | 160 | hover, icon swaps, indicators |
| `normal` | 240 | standard transitions, nav, route changes |
| `slow` | 400 | ambient / refresh sweeps only |
| `slower` | 640 | ambient fields only — never user-facing |

**Rule:** nothing between a user's action and its visible result exceeds
240 ms. `slow`/`slower` are reserved for non-blocking ambient motion.

## 2. Named motions (per action class)

| Name | ms | Easing | Where |
|---|---|---|---|
| `buttonPress` | 80 | standard | `.oi-btn:active` scale 0.97 |
| `cardPress` | 120 | standard | `.oi-press`, `.oi-card--interactive:active`, `OiPressable` |
| `navTransition` | 240 | standard | branch switches |
| `navIndicator` | 200 | emphasized | `.oi-nav-pill::after`, mobile nav pill |
| `screenEnter` | 280 | decelerate | `.oi-page-enter`, `OiPageTransition` |
| `cardEnter` | 240 | decelerate | `.oi-stagger` items |
| `staggerStep` | 30 | — | per-item delay increment (max 6 steps) |
| `fabPresent` | 240 | decelerate | `.oi-fab--enter`, `oi-fab-in` |
| `sheetPresent` | 320 | decelerate | sheets, `oi-sheet-in` |
| `modalPresent` | 200 | decelerate | dialogs |
| `successPop` | 320 | emphasized | `oi-pop`, `OiSuccessPop` |
| `errorNudge` | 240 | standard | `oi-nudge` — 5-keyframe horizontal nudge |
| `livePulse` | 1600 | standard | live dot opacity pulse |
| `liveRing` | 1800 | decelerate | `oi-ring` expanding ring on `.oi-live-ring` |
| `feedRefresh` | 400 | standard | `.oi-content-swap` cross-fade |
| `mediaFade` | 240 | standard | media reveal |
| `skeletonShimmer` | 1400 | standard | skeleton sweeps |

## 3. Curves

| Name | Cubic | Dart | Character |
|---|---|---|---|
| standard | (0.2,0,0,1) | `AppCurves.standard` | quick-in, gentle-out |
| decelerate | (0,0,0.2,1) | `AppCurves.decelerate` | entering elements |
| accelerate | (0.4,0,1,1) | `AppCurves.accelerate` | exiting elements |
| emphasized | (0.2,0,0,1.2) | `AppCurves.emphasized` | slight overshoot — indicators, pops |

## 4. Implementation inventory

**Web** (`packages/ui/src/styles/ui.css`):
- `.oi-page-enter` — every `ScreenStub` main rises+fades on mount (280 ms).
- `.oi-stagger > *` — feed/feed-like lists cascade at 30 ms/item (capped 6).
- `.oi-nav-pill[data-active]` — 3 px accent rail springs in on active nav.
- `.oi-press` / `.oi-card--interactive:active` — scale 0.97 / 0.985 press.
- `.oi-pop`, `.oi-nudge` — success / error feedback classes for JS toggles.
- `.oi-live-ring` — expanding 1.5 px live ring (1.8 s, compositor transform+opacity).
- `.oi-fab` — floating contextual control (circular, glass-floating, accent
  variant, enter animation). Applied to the feed's "N new reports" pill
  (fixed, top-center, `oi-fab--enter`) and the clips `+` composer.
- `.oi-content-swap` — skeleton → content cross-fade.

**Mobile** (`lib/design_system/motion.dart`):
- `AppCurves` — the four curves as Flutter `Cubic`s.
- `OiMotion.reduce(context)` / `OiMotion.of(context, d)` — reduced-motion
  gate: returns 1 ms when `MediaQuery.disableAnimations` is set.
- `OiHaptics` — semantic tiers: `nav()` lightImpact, `select()`
  selectionClick, `success()` mediumImpact, `warning()` heavyImpact.
  Flutter defers to the platform haptics setting automatically.
- `OiPressable` — press-scale wrapper (scale on tap-down, restores on
  release/cancel; optional haptic; GestureDetector + AnimatedScale only).
- `OiSuccessPop` — one-shot emphasized pop when a trigger flips.
- `OiPageTransition` — fade + 4.5% rise; wired as the shared
  `pageBuilder` (`_oiPage`) for every pushed route in `router.dart`
  (forward 240 ms, reverse 160 ms). Tab branches keep `IndexedStack`
  state — no re-mount, no transition.

**Floating nav** (`lib/app/shell.dart`): 66 px pill, 16 px horizontal +
safe-area margins, backdrop blur (20σ) when supported → solid surface
fallback, `0.14` edge-light border, deep drop shadow. Items: accent
indicator pill (springs to 14 px), outlined→filled icon cross-fade via
`AnimatedSwitcher` + emphasized scale. Center **Report**: 52 px gradient
circle inside the pill with glow shadow — prominent, never overlaps a
tap target; presses scale to 0.92 and fire `OiHaptics.success()`.

## 5. Reduced motion

- **Web:** the global `prefers-reduced-motion: reduce` block collapses every
  animation/transition to 1 ms — all new keyframes are covered.
- **Mobile:** `OiMotion.of()` wraps every duration added in this pass;
  `GlassConfig.blurAllowed` already consults `disableAnimations` so the
  ambient fields and nav blur degrade together.
- Information is never animation-dependent: indicators are also color+text.

## 6. Performance rules enforced

- All keyframes animate **transform and/or opacity only** — compositor
  properties; no layout or paint triggers.
- `will-change` is used only on the always-running ambient orbs
  (transform); the live ring is a `::after` border — cheap paint.
- No continuous opacity stacks: glass blur is confined to surfaces that
  need it (nav, sheets); ambient blur is `filter` on static children.
- Mobile: `AnimatedScale`/`AnimatedSwitcher`/`AnimatedContainer` — no
  bespoke controllers except ambient orbs; `RepaintBoundary` is provided
  by `BackdropFilter` on the nav pill.
- Stagger is delay-only (`animation-delay`) — zero extra controllers.

## 7. Haptic map

| Action | Tier | API |
|---|---|---|
| Tab / nav tap | light | `OiHaptics.nav()` |
| Filter chip, picker | selection | `OiHaptics.select()` (in `FilterChipOi`) |
| Report FAB, publish, save | medium | `OiHaptics.success()` |
| Destructive confirm | heavy | `OiHaptics.warning()` |

## 8. Measurements

Headless Chrome (1440×900, `/` feed): first paint unchanged (animations
start at `opacity: 0` — `oi-rise` holds `both` fill so nothing flashes).
`oi-stagger` worst case: 6×30 + 240 = 420 ms for a 6+ item feed — under
one frame budget of a full reload perception-wise. Route pushes: 240 ms
forward / 160 ms back. Profile-on-device: pending real-device pass —
`flutter run --profile` + DevTools frame chart; the only continuous
animations are the 3 ambient orbs (transform-only, 36–52 s cycles, GPU).
