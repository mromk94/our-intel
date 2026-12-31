# OUR INTEL — Screen Inventory (Prompt 03)

Every screen has a defined purpose, navigation path, component structure and
interaction behavior. Routes listed for both platforms:

- **Mobile:** `lib/app/router.dart` (go_router) — `AppRoutes.*`
- **Web:** Next.js App Router — `app/(app)/…`, `app/(auth)/…`
- **Admin:** separate app (`apps/admin`) — see §5

State contract (all screens): **loading** = shape-matched skeleton ·
**empty** = icon + reason + next action · **error** = cause + retry ·
**offline** = non-blocking banner, content stays usable · input is preserved
across failed submits.

---

## 1. Authentication (`/auth/*`)

| Screen | Route | Purpose | Key components |
|---|---|---|---|
| Welcome | `/auth` | Brand entry → register / sign in / guest | display type, 2 CTAs |
| Registration | `/auth/register` | Email + password → verify | Input ×2, Button |
| Login | `/auth/login` | Email/handle + password → app | Input ×2, recover link |
| Email verification | `/auth/verify-email` | 6-digit code | code field, resend |
| Phone verification | `/auth/verify-phone` | 6-digit code | code field, resend |
| Password recovery | `/auth/recover` | Email reset link → snackbar confirm | Input, Button |
| Account setup | `/auth/setup` | Handle, name, home location → app | Input ×3 |

Guest browse allowed; auth prompts attach at write actions (Prompt 06 wires
real auth + guards).

## 2. Main application

| Screen | Route | Purpose | Key components |
|---|---|---|---|
| Home feed | `/` | Segmented feed — Following / Local / Global | TabBar/FilterChips, IntelCard, app-bar actions → search/trends/notifications |
| Following feed | `/` seg 0 | Reports from followed users/areas | IntelCard list; empty → browse global |
| Local feed | `/` seg 1 | Reports in your home location | IntelCard list |
| Global feed | `/` seg 2 | All public reports | IntelCard list |
| Intel map | `/map` | Geo report markers + filter sheet | FilterChips, bottom-sheet filters, MapMarker (Prompt 09 surface) |
| Intel composer | `/compose` (mobile modal) · `/report` (web) | 8-step report wizard | see §4 |
| Intel detail | `/intel/:id` | Full report + actions | LocationHeader, badges, Confirm, Evidence sheet, comments, save/share |
| Intel timeline | `/intel/:id/timeline` | Revision + verification history | chronology list |
| Search | `/search` | Query entry + trending places | SearchField, LocationPills |
| Search results | `/search/results?q=` | Tabbed results | Reports/People/Places tabs |
| Trends | `/trends` | Trending topics/places | ranked list → search results |
| Shorts | `/shorts` | Reserved (post-MVP) | EmptyState |
| Live discovery | `/live` | Reserved (post-MVP) | EmptyState |
| Notifications | `/notifications` | Updates/confirms/follows/system | grouped list → intel detail |
| Messages | `/messages` | Private threads | EmptyState (MVP) |
| Collections | `/collections` | Saved + curated report sets | collection tiles |

## 3. User experience

| Screen | Route | Purpose |
|---|---|---|
| Public profile | `/user/:id` | Other user's identity + Follow + reports |
| Own profile | `/profile` | Identity, stats grid, edit/settings entry |
| Edit profile | `/profile/edit` | name/handle/bio/location form |
| Followers | `/profile/followers` | list surface |
| Following | `/profile/following` | list surface |
| Account settings | `/settings/account` | email/phone/password/data export |
| Privacy settings | `/settings/privacy` | anonymity default, location precision, visibility |
| Notification settings | `/settings/notifications` | channel toggles |
| Blocked accounts | `/settings/blocked` | list + unblock |
| Backend status | `/settings/status` | API connectivity diagnostic (Prompt 01 screen) |
| Design system | `/settings/design-system` (mobile) · `/design-system` (web) | component showcase |

## 4. Reporting wizard — 8 steps

`Report` is the raised center FAB — opens `/compose` as a fullscreen modal on
mobile, `/report` on web. Steps enforce minimum input; draft state survives
back-navigation and failed submits; close asks to discard.

| # | Step | Gate to continue |
|---|---|---|
| 1 | Report description | ≥20 chars; anonymous toggle |
| 2 | Country selection | required |
| 3 | Administrative-area selection | required (+ optional locality) |
| 4 | Category selection | required (+ optional subcategory) |
| 5 | Evidence attachment | optional — photo/video/audio tiles |
| 6 | Location confirmation | explicit checkbox — private location never stored publicly |
| 7 | Review submission | preview card + publish |
| 8 | Submission success | status = UNVERIFIED → back to feed |

## 5. Administration (separate experience)

`apps/admin` (:3100) is a distinct console, not part of the consumer nav:
moderation queue, user/report management, geography admin, category admin,
audit log. Its IA lands in Prompt 13; the app already consumes `@our-intel/ui`
so its chrome stays on-system.
