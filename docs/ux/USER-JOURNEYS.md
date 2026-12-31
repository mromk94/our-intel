# OUR INTEL — User Journeys (Prompt 03)

All journeys are navigable end-to-end in the implemented shells.
`▶` = implemented route · `→` = navigation edge.

## Account journeys

```
NEW REGISTRATION
/auth ▶ → register (email+password) → verify-email → verify-phone
      → setup (handle, name, location) → / home

RETURNING LOGIN
/auth ▶ → login → / home        (forgot? → /auth/recover → email → login)
```

## Browsing journeys

```
GLOBAL INTEL                 LOCAL INTEL
/ ▶ Global segment           / ▶ Local segment (home location)
  → card → /intel/:id          → card → /intel/:id
    ├ Confirm                  ├ Confirm
    ├ Evidence sheet           ├ Evidence sheet
    ├ Comment                  ├ Comment
    ├ Save (bookmark toggle)   ├ Save
    └ Timeline → /intel/:id/timeline
```

## Network journeys

```
FOLLOW A USER                     FOLLOW AN AREA
/ → author tap → /user/:id        /map → location pill → follow
  → Follow (snackbar confirm)       → chip shows accent state
  → their reports in Following    → area reports in Local/Alerts
```

## Reporting journey (the core loop)

```
FAB (＋) → /compose modal
  1 Describe    ─ facts ≥20ch, anonymous toggle
  2 Country     ─ flag list
  3 Area        ─ admin hierarchy of chosen country
  4 Category    ─ category → optional subcategory
  5 Evidence    ─ photo/video/audio tiles (optional)
  6 Location    ─ explicit confirm; private loc never public
  7 Review      ─ preview card → Publish
  8 Success     ─ status UNVERIFIED → feed
Guards: ≥20ch gate, discard confirm on close, draft kept on failure.
```

## Engagement journeys

```
VIEW REPORT          CONFIRM OBSERVATION        ADD EVIDENCE          COMMENT
/intel/:id ▶  →  Confirm btn → state    →  Evidence btn → bottom   →  comment
verified badge,    toggles + count       sheet → attach → trail      field →
stats, badges      (accent when on)      (Prompt 10 wiring)          post → toast
```

## Discovery journeys

```
SEARCH INCIDENT                   FILTER MAP REPORTS        SAVE REPORT
/ → 🔎 → /search                  /map → filter sheet →     /intel/:id → 🔖 →
  type → /search/results?q=         chips (verified, 24h,   toast → /collections
  → tabs: Reports/People/Places     category) → apply       → saved list
  → /intel/:id | /user/:id

RECEIVING UPDATES
Notifications 🔔 → update item → /intel/:id (timeline shows history)
```

## Failure & degradation behavior (global)

- **Submission fails** → draft preserved, error toast, retry from same step.
- **Feed fails** → error view + Retry; last-good content not destroyed.
- **Offline** → banner; reads use cached content; reports queue for send.
- **Empty** → every empty surface names the cause and offers a next action.
