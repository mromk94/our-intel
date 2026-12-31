# Contributing

## Git conventions

- **Branches:** `main` is protected. Feature work on `feat/<short-name>`,
  fixes on `fix/<short-name>`, chores on `chore/<short-name>`.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org):
  `feat(api): …`, `fix(web): …`, `chore(infra): …`, `docs(architecture): …`.
- **PRs:** small, reviewable, one concern each. Include what was tested.

## Environments

`development` → `staging` → `production`. Anything hitting staging/production
must have passed migrations on a fresh database and the relevant test suite.

## Secrets

Never commit secrets. `.env*` files are ignored except `*.example` templates
which contain placeholders only. Real secrets live in the environment or the
secrets manager — see `docs/security/SECURITY.md`.
