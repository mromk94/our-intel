# ADR-0001: Single monorepo with npm workspaces

- **Status:** Accepted
- **Date:** 2026-12-31
- **Deciders:** Principal architect (Prompt 01)

## Context

Our Intel ships four applications (mobile, web, admin, api), three backend
services and four shared packages. Domain code must cross package boundaries
(shared types, contracts, tokens, validation schemas) without version drift.

## Decision

One repository, npm workspaces (`package.json#workspaces`). No Turborepo/Nx
orchestrator for now.

## Consequences

- One lockfile → exact dependency manifest for the whole JS tree.
- `npm run <script> --workspaces --if-present` covers build/lint/test.
- No build-cache orchestration yet; acceptable at this size. If build times
  become painful we can layer Turborepo on top **without restructuring**.
- Flutter (`apps/mobile`) and Python (`services/ai-engine`) are inside the
  repo but outside npm workspaces — they have their own toolchains.

## Alternatives considered

- **Turborepo/Nx:** more machinery than the current scale justifies; revisit
  when CI build times matter.
- **Polyrepo:** rejected — contract drift between api/contracts and clients
  is the dominant risk in this product.
