# AGENTS.md — working agreement for coding agents

Read `docs/OUR_INTEL_MASTER_CONTEXT.md` before every task. Execute the vision
prompts (see `vision.md`) **sequentially** — never skip a phase.

## Non-negotiable engineering rules

1. No decorative interfaces that pretend to be functional; no dead buttons.
2. No hardcoded mock data in production code paths; seed data is isolated to `database/seeds`.
3. Never hardcode credentials; `.env` files are git-ignored, `.env.example` holds placeholders only.
4. Database changes go through `database/prisma` + `prisma migrate` — never hand-edit the DB.
5. Do not silently change API contracts in `packages/api-contracts`.
6. Public location data and restricted location data are always separated.
7. AI output is never treated as verified fact; it cites sources.
8. Verification status and incident status are independent dimensions — never merge them.
9. Keep report types (OBSERVATION/INCIDENT/ANNOUNCEMENT/INTELLIGENCE/REQUEST) distinct from categories.
10. Update `docs/OUR_INTEL_MASTER_CONTEXT.md` at the end of each prompt.

## Conventions

- Node 20, npm workspaces, TypeScript strict, ESM-only where feasible.
- API: URI versioning `/api/v{n}`, `{ data, meta }` success envelope,
  `{ error: { code, message, details, requestId } }` errors, cursor pagination.
- Lint: `npm run lint` · Format: `npm run format` · Tests: `npm run test`.
- Commits: Conventional Commits (see CONTRIBUTING.md).
