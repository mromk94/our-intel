# OUR INTEL — Interaction & Responsive Specifications (Prompt 03)

## Component → screen mapping

| Screen | Primary components (design system) |
|---|---|
| Feed | `IntelCard` ×N · `FilterChip` segments · `TopNav`/`AppBar` actions |
| Map | `MapMarker` · `FilterChip` · `BottomSheet` (filters) · `LocationPill` |
| Composer | wizard steps: `Input`/`TextField`, `Select`/`_OptionsStep`, category selector, `MediaPreview` tiles, confirm checkbox, preview `IntelCard` |
| Intel detail | `LocationHeader` · `VerificationBadge` · `StatusIndicator` · action buttons · `CommentItem` · evidence `BottomSheet` |
| Search | `SearchField` · `LocationPill` · tabbed results (`IntelCard`/`ProfileCard`) |
| Profile | `Avatar`/`ProfileCard` · `StatCard` grid · `LocationPill` · tabs |
| Notifications | grouped list rows → intel |
| Shorts/Live | `EmptyState` (reserved surfaces) |
| Auth | `Input`/`Button` forms; code fields |
| All | `ScreenScaffold` (mobile) / `ScreenStub` (web) — loading/empty/error/offline chrome |

## Interaction specifications

| Interaction | Spec |
|---|---|
| Button press | scale 0.97, 120ms (`buttonPress` token) |
| Card → detail | `cardEnter` rise on feed cards; push transition 240ms |
| Report FAB | always reachable; opens modal composer; draft persists until discard/confirm |
| Composer back | step −1 within wizard; at step 0 → discard dialog |
| Composer publish | loading → success view → feed; failure keeps draft + toast + retry |
| Confirm/evidence/comment | inline state change + snackbar; evidence via bottom sheet |
| Save report | bookmark toggle on detail; collections counter |
| Theme switch | `ThemeProvider` — system/light/dark; no flash (initial `data-oi-theme`) |
| Toasts | `toast(msg, kind)` — info/success/error, 4s, `aria-live` |
| Pull refresh | `feedRefresh` motion on feeds (400ms) |
| Live pulse | `StatusIndicator active` + live `MapMarker` — 1.4s infinite |

## State contract per screen

```
phase: loading → skeleton (shape-matched to the screen's content)
phase: ready   → content | empty(icon + reason + next action)
phase: error   → icon + cause + Retry (input preserved by owner)
flag:  offline → banner above content; reads cached; writes queue
```

Mobile: `ScreenScaffold` enforces this — `phase`, `offline`, `empty`,
`errorMessage`, `onRetry`, `skeleton` props. Web: `ScreenStub` + ui
`Skeleton`/`EmptyState`/`ErrorState` per route.

## Responsive behavior

| Width | Mobile pattern | Web pattern |
|---|---|---|
| <640 | bottom nav + FAB; single column; sheets bottom-anchored | bottom nav + FAB; cards 1-col |
| 640–1023 | same, wider gutters | bottom nav; `oi-grid--2` cards |
| ≥1024 | n/a (tablet: rail optional later) | persistent left rail (240px), `oi-container-lg`, rail carries primary + secondary nav + Report button |

- Page gutter: `clamp(16px, 4vw, 40px)` (`--oi-page-gutter`).
- Composer: fullscreen modal on mobile; centered card flow on web.
- Map filters: bottom sheet on mobile; popover/panel on web.
- Auth: max 400px centered column on web.

## Accessibility

- Every screen: visible `title`, one `h1`/`titleScreen`, labeled icon-only controls.
- Status never color-only (badge = icon + label + color).
- Focus ring `--oi-border-focus` on all interactive elements.
- Reduced-motion collapses all token-driven animations.
- Composer reachable & operable by keyboard (web) / focus order (mobile).
