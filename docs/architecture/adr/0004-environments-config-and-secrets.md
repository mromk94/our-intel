# ADR-0004: Environments, configuration and secrets

- **Status:** Accepted
- **Date:** 2026-12-31

## Context

Three environments (development/staging/production), many services, strict
no-hardcoded-credentials rule.

## Decision

1. One **root `.env`** is the canonical catalog; `.env.example` documents
   every variable with placeholders. Per-app `.env` files may override
   (precedence: `process.env` > app `.env` > root `.env`).
2. API uses `@nestjs/config` with a typed `configuration()` factory and
   boot-time `validateEnv()` — fails fast on missing `DATABASE_URL` and on
   placeholder secrets outside development.
3. Prisma/seed scripts load the root env via `dotenv-cli` (`-e ../../.env`).
4. Real secrets in shared/staging/production environments must come from a
   secrets manager or CI-injected env vars — never files committed to git.
5. `.gitignore` covers `.env`, `.env.local`, `.env.*.local`, keys and pem
   files; only `*.example` templates are committed.

## Consequences

- New service = new rows in `.env.example`; one place to audit config surface.
- Boot failure on missing config is loud and immediate — no silent defaults
  for secrets.
