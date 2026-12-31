# Dependency Manifest — Prompt 01

Canonical record of what the platform depends on and why. Exact resolved
versions are authoritative in `package-lock.json` (JS),
`apps/mobile/pubspec.lock` (Dart) and `services/ai-engine/requirements*.txt`
(Python).

## Runtime toolchains

| Toolchain | Version  | Purpose                              |
| --------- | -------- | ------------------------------------ |
| Node.js   | ≥20.11   | API, web, admin, workers             |
| npm       | ≥10      | workspace package manager            |
| Python    | 3.12     | ai-engine                            |
| Flutter   | 3.32.4   | mobile (Dart ^3.8.1)                 |
| Docker    | Compose  | Postgres+PostGIS 16-3.5, Redis 7, Mailpit |

## `apps/api` (@our-intel/api)

| Dependency                        | Version    | Purpose                                |
| --------------------------------- | ---------- | -------------------------------------- |
| @nestjs/common/core/platform-express | ^11.2.16 | application framework                  |
| @nestjs/config                    | ^4.0.2     | typed configuration                    |
| @nestjs/swagger                   | ^11.2.3    | OpenAPI docs at /api/docs              |
| @prisma/client                    | ~6.19.3    | database client                        |
| class-validator / class-transformer | ^0.15/^0.5 | request DTO validation               |
| helmet                            | ^8         | security headers                       |
| compression                       | ^1.7       | response compression                   |
| ioredis                           | ^5.4.2     | redis client (health, cache, queues)   |
| nestjs-pino / pino / pino-http    | ^4/^9/^10  | structured logging                     |
| pino-pretty                       | ^13        | dev log rendering                      |
| rxjs / reflect-metadata           | ^7/^0.2    | NestJS peers                           |
| jest + ts-jest + supertest (dev)  | ^29/^7     | unit + e2e tests                       |
| @nestjs/cli (dev)                 | ^11        | build/dev CLI                          |

## `apps/web` + `apps/admin`

| Dependency          | Version   | Purpose                    |
| ------------------- | --------- | -------------------------- |
| next                | ^15.5.31  | App Router framework       |
| react / react-dom   | ^19.1     | UI                         |
| eslint-config-next  | ^15.5.31  | linting                    |
| typescript          | ~5.9.3    | typecheck                  |

## `services/media-worker` + `services/incident-processor`

| Dependency | Version  | Purpose                       |
| ---------- | -------- | ----------------------------- |
| bullmq     | ^5.34    | queue workers                 |
| ioredis    | ^5.4.2   | redis connection              |
| pino       | ^9.6     | structured logs               |
| tsx        | ^4.19    | dev runner                    |

## `services/ai-engine` (Python)

| Package           | Version  | Purpose                    |
| ----------------- | -------- | -------------------------- |
| fastapi           | 0.115.6  | service framework          |
| uvicorn[standard] | 0.34.0   | ASGI server                |
| pydantic / -settings | 2.10.x | config + models            |
| httpx             | 0.28.1   | outbound HTTP              |
| pytest / ruff (dev) | 8.3/0.8 | tests + lint               |

## `database` (@our-intel/database)

| Dependency      | Version   | Purpose                          |
| --------------- | --------- | -------------------------------- |
| prisma          | ~6.19.3   | schema, migrations, client gen   |
| @prisma/client  | ~6.19.3   | generated client                 |
| dotenv-cli      | ^7.4      | loads root .env for prisma CLI   |
| tsx             | ^4.19     | seed runner                      |

## `packages/*`

- `shared-types`, `api-contracts`, `design-tokens`: typescript only.
- `validation-schemas`: `zod ^4`.

## Reserved for later prompts

WebSockets (`socket.io` / `@nestjs/websockets`), R2 (`@aws-sdk/client-s3`),
MapLibre, throttling (`@nestjs/throttler`), argon2/bcrypt, BullMQ dashboards,
monitoring (OpenTelemetry/Sentry), OpenSearch (when justified).
