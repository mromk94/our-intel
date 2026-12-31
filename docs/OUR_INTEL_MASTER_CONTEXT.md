# OUR INTEL — MASTER CONTEXT

> Living project memory. **Read this file before every new prompt.**
> Update it at the end of every completed prompt.

## Product vision

Global, community-powered intelligence + social network: report, discover,
verify, discuss and track real-world events. **"The world, reported by the
people living in it."** Initial launch market: Nigeria (2027 elections
ambition); architecture is global-ready from day one. Design language:
"Global Intelligence Minimalism" — premium, dark-first, information-dense,
civilian (not military-surveillance aesthetic).

## Programme position

| Prompt | Scope                                  | Status        |
| ------ | -------------------------------------- | ------------- |
| 01     | Foundation & architecture              | ✅ complete    |
| 02     | Design system & brand                  | ✅ complete    |
| 03     | UX & screen architecture               | ✅ complete    |
| 04     | Backend + database schema              | ⬜ next        |
| 05     | Geography engine                       | ⬜             |
| 06     | Auth & profiles                        | ⬜             |
| 07     | Intel reporting & composer             | ⬜             |
| 08     | Feed & interactions                    | ⬜             |
| 09     | Map & location intelligence            | ⬜             |
| 10     | Verification & evidence                | ⬜             |
| 11     | Search, trends, Intel Pulse            | ⬜             |
| 12     | Notifications & realtime               | ⬜             |
| 13     | Admin & trust/safety                   | ⬜             |
| 14     | Security & production readiness        | ⬜             |
| 15     | Final integration & release            | ⬜             |
| 16–19  | Shorts, Live, AI, Pro/API (post-MVP)   | ⬜ later       |

## Locked decisions

- Monorepo, npm workspaces (ADR-0001). No orchestrator yet.
- Stack + pins: NestJS ^11, Next.js ^15.5, Prisma ~6.19, TS ~5.9, BullMQ ^5,
  Flutter 3.32.4, Python 3.12/FastAPI (ADR-0002).
- Prisma lives in `database/`; PostGIS via extensions; geometry through
  `Unsupported` + raw SQL (ADR-0003). Prisma 7/8 upgrade = planned work.
- Env/secrets model: root `.env` catalog + per-app overrides + boot
  validation (ADR-0004).

## API conventions (must not drift)

- `/api` prefix + URI version → `/api/v1/...`; OpenAPI at `/api/docs`.
- Success `{ data, meta{requestId} }`; error `{ error{code,message,details,requestId} }`.
- Cursor pagination for feeds; class-validator DTOs; pino structured logs.

## Database conventions

- UUID v4 PKs, UTC `timestamptz`, soft delete (`deletedAt`), revisions,
  transactional outbox. PostGIS `geography(…,4326)`; public vs restricted
  location always separated.

## Domain rules burned in early

- Report types ≠ categories. Verification status ≠ incident status.
- AI suggests; never auto-verifies. Volume ≠ confirmed severity.
- Likes/reactions ≠ evidence-based confirmation.

## Completed so far

- Repo audit, monorepo scaffold, docker infra (PostGIS/Redis/Mailpit).
- NestJS API: config, logging, envelope, error filter, health/readiness,
  OpenAPI, unit + e2e tests.
- Next.js web + admin shells wired to API health. Flutter shell wired to API
  health. FastAPI ai-engine. Two BullMQ worker scaffolds.
- Docs: architecture, 4 ADRs, dependency manifest, dev setup, security
  baseline, git conventions.
- **Design system (Prompt 02):** semantic tokens (`design-tokens` → CSS vars
  + generated Dart), `packages/ui` React library (30 components incl.
  signature `LocationHeader`), dark+light themes w/ `ThemeProvider`, motion
  tokens, typography scale, Flutter `design_system/` (theme + widgets +
  showcase), web showcase at `/design-system`, full docs in
  `docs/design-system/DESIGN-SYSTEM.md`.
- **UX architecture (Prompt 03):** mobile uses `go_router` +
  `StatefulShellRoute` — 5 primary destinations (Home/Map/Report-FAB/
  Shorts/Profile) + all secondary + auth flow + 8-step report composer +
  intel detail/timeline. Web mirrors via `(app)`/`(auth)` route groups.
  `ScreenScaffold` enforces loading/empty/error/offline states.
  Docs: `docs/ux/` (inventory, navigation, journeys, interaction specs).

## Outstanding / known issues

- Docker daemon must be started manually (`open -a Docker`).
- **Host port note:** local Postgres/Redis already occupied 5432/6379 — docker
  publishes on **5433/6380**; `DATABASE_URL`/`REDIS_URL` reflect this.
- `countries` is the only table — full schema in Prompt 04.
- Workers have no job handlers yet; web/admin/mobile are connectivity shells.
- WebSockets, throttling, auth guards intentionally absent until their prompts.
- `next lint` deprecation warnings (cosmetic; ESLint still runs clean).
- Jest "did not exit" warning after suites pass (open handle — non-blocking;
  investigate when suite grows).

## Prompt 03 verification evidence

- `flutter analyze` clean; `flutter test` 1/1 (nav shell: five destinations).
- `next build`: 22 routes — all app + auth + intel/[id] + report wizard ship.
- `npm run lint` + `npm run typecheck`: all workspaces clean.

## Prompt 02 verification evidence

- `@our-intel/ui` lint + typecheck clean; consumed by web + admin
  (`transpilePackages` in both `next.config.ts`).
- `npm run generate:dart` → `apps/mobile/lib/design_system/tokens.dart`.
- `next build`: web (incl. `/design-system` route) + admin clean.
- `flutter analyze`: no issues; `flutter test` 1/1 pass.
- `npm run lint` + `npm run typecheck`: all 10 workspaces clean.

## Prompt 01 verification evidence

- `npm install`: 937 packages, clean.
- `prisma migrate dev`: `init` applied — postgis extension + `countries` table.
- API unit tests 4/4, e2e 3/3. ai-engine pytest 3/3. flutter test 1/1.
- `npm run lint` + `npm run typecheck`: all workspaces clean.
- `next build` passes for web and admin.
- Live: `GET /api/v1/health` → `ok` (database up, redis up); web + admin +
  media-worker `/health` verified against real dependencies.
