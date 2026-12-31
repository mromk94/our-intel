# OUR INTEL — Design System

**Design language:** "Global Intelligence Minimalism" — dark-first, calm,
evidence-oriented. Communicates intelligence, trust, immediacy, global
connectivity, and community. Deliberately *not* military-surveillance styling:
no green-terminal aesthetics, no tactical iconography, no gratuitous glow.

**Brand proposition:** *The world, reported by the people living in it.*

---

## 1. Tokens

Single source of truth: `packages/design-tokens/src/tokens.json`.

| Consumer | Generated artifact |
|---|---|
| React (web + admin) | `packages/ui/src/styles/tokens.css` → CSS custom properties under `[data-oi-theme]` |
| Flutter (mobile) | `apps/mobile/lib/design_system/tokens.dart` via `npm run generate:dart --workspace @our-intel/design-tokens` |
| TypeScript | `packages/design-tokens/src/index.ts` typed accessors (`themeColors`, `verificationColor`, `incidentColor`, `categoryColor`, `motion`, `spacing`, `radius`, `typography`, `breakpoints`) |

### Semantic rules

- Components **must** consume semantic tokens (`--oi-accent-primary`,
  `oi.badge--verified`), never literal hex values.
- **Verification status** and **incident status** are independent dimensions —
  never merge them into a single color concept.
- Status colors are always paired with icon and/or label — never color alone.
- `confirmations` on an `IntelCard` are accent-highlighted: they are
  evidence-weighted, not likes.

### Themes

Dark (default): bg `#090D14`, bg-secondary `#111824`, elevated `#182333`,
accent `#39A7FF`, accent-2 `#54D6C8`, text `#F4F7FB`/`#98A6B8`,
border `#263447`, success `#36C98F`, warning `#F4B84A`, danger `#F05B68`.
Full light theme ships in `tokens.json` / `tokens.css` / `AppColorsLight`.

**Switching (web):** `ThemeProvider` sets `data-oi-theme` on `<html>`, persists
to `localStorage`, follows the OS on `'system'`. Apps default to dark via
`<html data-oi-theme="dark">` to prevent first-paint flash.

**Switching (mobile):** `AppTheme.dark()` / `AppTheme.light()` on
`MaterialApp`. Currently `themeMode: ThemeMode.dark` (dark-first); a user
preference arrives with settings in Prompt 03+.

---

## 2. Typography

Inter, with system fallback. Scale defined in `tokens.typography.scale` —
mirrored as CSS classes (`.oi-display` … `.oi-stat-value`) and Dart
`AppTypography` consts.

| Token | px / lh | Use |
|---|---|---|
| `display` | 32/40 | Brand statements, hero surfaces |
| `titleScreen` | 24/32 | Screen titles |
| `titleSection` | 18/26 | Section headers, card group titles |
| `titleCard` | 16/24 | Card titles, names |
| `body` | 15/24 | Primary reading text |
| `bodySmall` | 14/20 | Dense body, descriptions |
| `meta` | 13/18 | Metadata, handles, timestamps |
| `caption` | 12/16 | Captions, badges |
| `overline` | 11/14 | Uppercase eyebrows, section labels |
| `stat` / `statSmall` | 24/32 · 16/22 | Numeric statistics (tabular figures) |

**Accessibility scaling:** sizes use px for precision but layout is rem-safe;
Flutter honours `MediaQuery.textScaler`. Never hard-cap text scale below the
OS setting.

---

## 3. Motion

Tokens in `tokens.motion` → `--oi-dur-*`, `--oi-ease-*`, `AppMotion`.

| Named motion | Duration | Use |
|---|---|---|
| buttonPress | 120ms scale 0.97 | All pressables |
| cardEnter | 240ms rise 6px | Feed/card entrance (`oi-card-enter`) |
| navTransition | 240ms | Route transitions |
| sheetPresent | 320ms decelerate | Bottom sheet slide-up |
| overlayFade | 200ms | Overlay scrims |
| toastEnter | 240ms | Toast slide-in |
| livePulse | 1.4s infinite ease-in-out | `StatusIndicator` active dot, live markers |
| feedRefresh | 400ms | Pull-to-refresh indicator |

Rule: **animation only when it improves understanding or interaction.** All
transforms honor `prefers-reduced-motion` (`.oi` scopes reduce durations).

---

## 4. Component catalog

React implementations live in `packages/ui`; Flutter equivalents in
`apps/mobile/lib/design_system/`. Every component has documented variants and
states; the live reference is `/design-system` (web) and the
`DesignSystemScreen` (mobile).

### Actions

| Component | Variants | States |
|---|---|---|
| `Button` | primary · secondary · ghost · danger; sizes sm/md/lg; `block`; `iconLeft`/`iconRight` | default, hover, press (scale), focus-visible, `loading` (spinner + disabled), `disabled` |
| `IconButton` | `bordered`, `active`, sizes sm/md | default, hover, press, focus, disabled; `label` required (a11y) |

### Forms

| Component | Notes |
|---|---|
| `Input` | `label`/`hint`/`error` wired with `aria-describedby` + `role="alert"` |
| `SearchField` | pill field, leading icon, `onClear` affordance |
| `Select` | deliberate native `<select>` — best mobile + a11y for free |
| `LocationSelector` | progressive Country → admin area → locality; data supplied by caller (geography API, Prompt 05); no hardcoded geographies |
| `CategorySelector` | category unlocks subcategory list |

### Identity & status

| Component | Notes |
|---|---|
| `Flag` | ISO alpha-2 → regional-indicator emoji; zero assets; `label` for a11y |
| `LocationPill` | followed-area pill, `accent` for followed state |
| `VerificationBadge` | 5 statuses; `compact` icon-only mode keeps sr-only label |
| `StatusIndicator` | 5 incident statuses; `active` pulses (live status pulse) |
| `FilterChip` | `active` toggle + optional `count` |
| **`LocationHeader`** | **Signature component** — flag + `COUNTRY \| REGION \| LOCALITY · landmark` + category badge. Compact single-line, muted pipe separators. See §5. |
| `MapMarker` | category-colored pin, status ring, cluster count variant |

### Content

| Component | Notes |
|---|---|
| `IntelCard` | Core feed unit: LocationHeader + author + title + description + media + verification/incident badges + stats strip. `onPress` makes it interactive (`role="button"`, keyboard). |
| `ProfileCard` / `Avatar` | name + @handle + meta + verified check + trailing action |
| `CommentItem` | threaded (recursive, one visual indent), `onReply`/`onReact` |
| `StatCard` | label + tabular-nums value + directional delta (▲/▼/▬) |

### Navigation

| Component | Notes |
|---|---|
| `TopNav` | sticky header: `leading`/`title`/`actions` slots, `onBack` |
| `BottomNav` | 5-destination pattern; raised center `report` FAB slot; `aria-current` |

### Overlays & feedback

| Component | Notes |
|---|---|
| `BottomSheet` | portal, drag-handle, Escape + overlay dismiss, locks scroll |
| `Modal` | centered dialog, same dismiss model |
| `ConfirmDialog` | Modal preset; `destructive` → danger confirm; `loading` state |
| `ToastProvider`/`useToast` | `toast(msg, 'info'|'success'|'error')`, `aria-live="polite"` |
| `Skeleton`/`SkeletonCard` | shimmer placeholders matched to content shape |
| `EmptyState` / `ErrorState` | icon + title + body + optional action (`role="status"`/`"alert"`) |

### Media

| Component | Notes |
|---|---|
| `MediaPreview` | image / video (play affordance + duration badge) / audio |
| `VideoPreview` | MediaPreview preset for feeds |
| `ImageGallery` | 1→full · 2→split · 3→feature+stack · 4+→2×2 with `+N` overflow |

---

## 5. Signature component: `LocationHeader`

```
🇳🇬 NIGERIA | LAGOS | ETI-OSA · Near airport  [ELECTION]
```

- Flag from `countryCode` (ISO alpha-2), `country` uppercased, `region`,
  `locality`, optional `landmark` (muted), optional `category` badge.
- **Visually compact by contract** — single line, `caption` scale, pipe
  separators in `--oi-border-strong`. Overflow ellipsizes; never wraps.
- **Zero hardcoding:** renders whatever the geography layer supplies (works
  for Nigeria's states, Brazil's regions, single-city nations, countries
  without flags in the dataset — `Flag` falls back to 🏳️).
- Flutter: `LocationHeader` widget in `components.dart`; used by `IntelCard`.

---

## 6. Responsive layout standards

| Breakpoint | Width | Primary shift |
|---|---|---|
| `sm` | <640px | single column, bottom nav, gutters 16px |
| `md` | ≥640px | 2-col card grids (`oi-grid--2`), gutters widen |
| `lg` | ≥1024px | container capped at `--oi-container-lg` (1080px), top-nav pattern |
| `xl` | ≥1440px | content stays capped; density unchanged |

- Page padding uses `--oi-page-gutter: clamp(16px, 4vw, 40px)`.
- Cards/reflow use `auto-fill` grids — no per-breakpoint rewrites.
- Typography scales down one step at ≤768px (display→26px).
- Touch targets ≥44px (`tokens.touchTarget.min`); `Button md` is 40px web /
  48px Flutter (native convention) — increase to lg for primary touch flows.

---

## 7. Accessibility standards

- **Contrast:** dark theme pairs meet WCAG AA (text `#F4F7FB` on `#090D14`
  ≈ 16:1; secondary `#98A6B8` on `#090D14` ≈ 7:1; accent on bg ≥ 4.5:1).
- **Focus:** `:focus-visible` ring in `--oi-border-focus` on every interactive
  element (`ui.css` base layer).
- **Semantics:** icon-only controls require `label`; status is
  icon+label+color; `aria-current`, `aria-pressed`, `role="alert"`/`"status"`
  wired in components; overlays use `role="dialog" aria-modal`.
- **Motion:** reduced-motion media query collapses all animation durations.
- **Flags:** emoji flags carry `aria-label` with the country name when
  `label` is provided, `aria-hidden` otherwise.

---

## 8. Showcase & living reference

- **Web:** `apps/web` → `/design-system` (build-verified; theme switcher in the top nav).
- **Mobile:** `apps/mobile` → "Open design system showcase" on the status screen.
- **Admin:** consumes the same `@our-intel/ui` package — no duplicated styles.

When adding a component: implement in `packages/ui`, mirror in
`apps/mobile/lib/design_system/` if it ships on mobile, demo it on both
showcases, document it in §4.
