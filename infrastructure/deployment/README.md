# Deployment

Deployment manifests (containers, environment promotion, rollback) will live here.

Planned environments: `development` (local docker-compose) → `staging` → `production`.

Decisions pending: hosting provider, container registry, orchestration target,
managed PostgreSQL/PostGIS and Redis providers. Track in ADRs under
`docs/architecture/adr/`.
