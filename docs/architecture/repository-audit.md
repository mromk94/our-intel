# Repository Audit — Prompt 01

**Date:** 2026-12-31
**Auditor:** Devin (acting as principal software architect)

## State before this task

The repository at `/Users/mac/Desktop/our_intel` contained exactly one file:

| File        | Size   | Contents                                                        |
| ----------- | ------ | --------------------------------------------------------------- |
| `vision.md` | ~49 KB | Product vision + 19-prompt master implementation programme      |

- No source code, no package manifests, no version control, no configuration.
- **Verdict: greenfield project.** Nothing existed to preserve, break, or
  overwrite. No broken functionality or architectural inconsistencies were
  found because there was no implementation.

## Environment audit

| Tool    | Available | Version / notes                                        |
| ------- | --------- | ------------------------------------------------------ |
| Node.js | yes       | v20.19.4 (engines pinned `>=20.11.0`, `.nvmrc` = 20)   |
| npm     | yes       | 10.8.2                                                  |
| Python  | yes       | 3.12.8                                                  |
| Flutter | yes       | 3.32.4 (Dart 3.8.1), Homebrew Cask install             |
| Docker  | partial   | CLI 29.8.0 + Compose v5.5.1 installed; daemon must be  |
|         |           | started manually (`open -a Docker`)                     |
| Git     | yes       | repo initialized during this task                       |

## Decisions taken during initialization

- npm workspaces chosen over Turborepo/Nx: zero extra tooling, sufficient for
  this monorepo's needs, upgradeable later without restructuring.
- Prisma schema lives in `database/` (not inside `apps/api`) because the
  geography import pipeline and workers also touch the database; the generated
  `@prisma/client` is a shared, hoisted dependency.
- NestJS pinned to v11 (v12.8.0 released 2026-12-29 — too fresh for a
  foundation); Next.js to 15.5.x; Prisma to 6.19.x (v8 has breaking
  config/generator changes); TypeScript to ~5.9.
- `mailpit` added to compose — verification emails (Prompt 06) need a local
  SMTP target; adding it now avoids re-editing infra later.

## Files created

See the Prompt 01 completion report. No files were modified or deleted
(`vision.md` preserved untouched).
