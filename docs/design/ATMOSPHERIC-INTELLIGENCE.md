# Atmospheric Intelligence — Design Language (Our Intel 2.0, Prompt 01)

The platform's evolved visual system: layered glass surfaces over a living
ambient atmosphere, inside the established Our Intel palette. Information
stays primary — decoration never competes with intel.

## Tokens (single source of truth)

`packages/design-tokens/src/tokens.json` → `glass` + `ambient` groups;
CSS custom properties in `packages/ui/src/styles/tokens.css` (dark + light);
Flutter implementations in `apps/mobile/lib/design_system/glass.dart`.

Palette (unchanged identity): bg `#090D14` / `#111824` / `#182333`,
accent `#39A7FF` + `#54D6C8`, text `#F4F7FB` / `#98A6B8`.

## Glass surfaces — 4 variants

| Variant | Blur | Fill (dark) | Use |
|---|---|---|---|
| `primary` | 18px | `rgba(17,24,36,.72)` | nav rail, bottom nav, sticky page heads, chat panel |
| `secondary` | 10px | `rgba(24,35,51,.55)` | cards, stats, chat bubbles, controls |
| `floating` | 24px | `rgba(24,35,51,.82)` + e3 shadow | sheets, modals, toasts, map overlays, key reveal |
| `ambient` | 2px | `rgba(9,13,20,.40)` | large background surfaces |

Web: `.oi-glass .oi-glass--{variant}` in `packages/ui/src/styles/ui.css`.
Mobile: `GlassPanel(variant: GlassVariant.x)` in `design_system/glass.dart`.

### Fallback contract (non-negotiable)

- Default render = **solid high-contrast** (`--oi-glass-solid-*`).
- Translucency + `backdrop-filter` applies only inside
  `@supports (backdrop-filter: blur(2px))`.
- `prefers-reduced-transparency: reduce` → solid, no blur. Contrast and
  hierarchy are identical either way.
- Mobile: `GlassConfig(blurEnabled: false)` or OS reduce-motion → solid fill.

## Ambient background

`.oi-ambient` (web) / `AmbientBackground` (mobile): fixed, `z-index:-1`,
pointer-events none. Three radial light fields —
cyan `#39A7FF` (16%), violet `#8E7BFF` (10%), teal `#54D6C8` (10%) — plus a
bottom horizon fade. Slow drift (36/44/52 s) via transform-only animation.

- `prefers-reduced-motion` → orbs frozen (web), controller never starts (mobile).
- Never placed behind dense text at high opacity; sits under all content.

## Depth system

- Cards: `inset 0 1px 0` edge illumination + `--oi-shadow-1`; interactive
  hover → `translateY(-1px)` + `--oi-shadow-2` + stronger border.
- New `--oi-shadow-4` (24px/64px) for floating elements.
- Accent CTAs use `linear-gradient(135deg, primary, primaryActive)` + a
  colored ambient glow — used sparingly (Report, Ask, Go Live, Publish).

## Screen-level mapping

| Surface | Treatment |
|---|---|
| App shell | ambient layer; glass left rail / glass bottom nav |
| Every page head | `.oi-page-head` sticky primary-glass band (ScreenStub) |
| Feed/intel cards | elevated `.oi-card` — edge light + hover lift |
| Auth | centered floating-glass card over full ambient field + brand mark |
| Map | floating-glass hotspot panel + pins; ambient stays under tiles |
| Clips | glass action rail, glass comments sheet, gradient FAB |
| Live | glass broadcast cards, glass chat rail, floating map pins |
| Intel AI | floating-glass input bar, glass bot bubbles, gradient user bubbles, glass cite chips |
| Pro | glass org/stat cards, gradient bars, floating key-reveal |
| Mobile | ambient under `ScreenScaffold` body, blurred AppBar + glass BottomAppBar, edge-lit IntelCard |

## Files

- `packages/design-tokens/src/tokens.json` — glass + ambient token groups
- `packages/ui/src/styles/tokens.css` — `--oi-glass-*`, `--oi-ambient-*`
- `packages/ui/src/styles/ui.css` — `.oi-glass`, `.oi-ambient`, `.oi-orb`,
  `.oi-page-head`, upgraded `.oi-card`/nav/sheet/modal/toast
- `apps/web/components/web-shell.tsx` — ambient layer + glass rail
- `apps/web/components/screen-stub.tsx` — sticky glass page head
- `apps/web/app/(auth)/layout.tsx` — ambient + floating card
- `apps/web/app/globals.css` — clips/live/ai/pro glass surfaces
- `apps/mobile/lib/design_system/glass.dart` — `GlassPanel`,
  `AmbientBackground`, `GlassConfig`
- `apps/mobile/lib/app/states.dart`, `shell.dart` — ambient body,
  glass app bar / bottom bar
- `apps/mobile/lib/design_system/components.dart` — edge-lit IntelCard

## Before / after

Screenshots: `docs/design/before/` vs `docs/design/after/`
(home, map, live, ai, pro, trends, auth).
