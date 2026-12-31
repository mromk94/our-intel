# OUR INTEL — Navigation Architecture (Prompt 03)

## Primary navigation (mobile)

```
┌──────────────────────────────────────────────────────────┐
│  Home        Map        (＋)        Shorts      Profile   │
│  feed        intel map  REPORT      video       you       │
│                          ↑ raised accent FAB              │
└──────────────────────────────────────────────────────────┘
```

- Five primary destinations; Report is a **modal action**, not a browsing tab —
  it pushes `/compose` fullscreen and never appears as a selected tab state.
- Implemented as `StatefulShellRoute.indexedStack` — tab state (scroll
  position, feed segment, filters) survives switching.
- Web mirrors it: persistent left rail ≥1024px, `BottomNav` + FAB below.

## Reachability graph

```
                         ┌──────────┐
                         │  /auth   │ ← sign-out / first run
                         └────┬─────┘
                              │ guest or authenticated
                              ▼
   ┌──────────────────────────┴───────────────────────────┐
   │                    AppShell (5 primary)               │
   └───┬──────────┬──────────┬───────────────┬────────────┘
       │          │          │               │
   ┌───▼───┐  ┌───▼───┐  ┌───▼───┐      ┌────▼─────┐
   │ Home  │  │  Map  │  │Shorts │      │ Profile  │── settings/*
   └───┬───┘  └───┬───┘  └───────┘      │          │── edit/followers/following
       │          │                     └──────────┘
       │          │  /compose (modal) ← REPORT FAB (global)
       │          │  /intel/:id      ← card tap, notification tap, search tap
       │          │  /intel/:id/timeline
       │          │  /user/:id       ← author taps, people results
       │          │
   app-bar/secondary (all push, never dead-end):
       /search → /search/results?q=
       /trends → results
       /notifications → intel detail
       /messages · /collections · /live · /settings
```

## Navigation rules

- **No dead ends:** every leaf screen offers a forward action (empty states
  link onward — e.g. empty Following feed → global feed).
- **Composer is guarded:** back/close mid-draft asks to discard; failed
  submit keeps all input.
- **Deep links:** `/intel/:id`, `/user/:id`, `/search/results?q=` are
  shareable routes on both platforms.
- **Auth is non-blocking:** guests browse; write actions prompt sign-in
  (Prompt 06 guards).
- **Admin is separate:** `apps/admin` has its own nav — never linked from
  the consumer shell.
