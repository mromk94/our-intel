# API documentation

Interactive OpenAPI docs are served by the API itself:

- `GET /api/docs` — Swagger UI (when `API_DOCS_ENABLED=true`)
- `GET /api/docs-json` — OpenAPI JSON document

Conventions are locked in `docs/architecture/ARCHITECTURE.md` §3 and the
shared contract types in `packages/api-contracts`.

Endpoint catalogue lands as modules are implemented (Prompts 04–13).
