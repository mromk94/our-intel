# OUR INTEL

> The world, reported by the people living in it.

A global, community-powered intelligence platform: people report, discover,
verify, discuss and track real-world events. Social networking + citizen
reporting + geographic intelligence + AI-assisted discovery.

- **Initial launch market:** Nigeria — **architecture:** global-ready.
- **Status:** Prompt 01 complete — engineering foundation.

## Stack

| Layer        | Technology                                        |
| ------------ | ------------------------------------------------- |
| Mobile       | Flutter (Android + iOS)                            |
| Web          | Next.js 15                                         |
| Admin        | Next.js 15                                         |
| API          | NestJS 11 / Node 20 / TypeScript                   |
| Database     | PostgreSQL 16 + PostGIS, Prisma 6 ORM              |
| Cache/queues | Redis 7, BullMQ                                    |
| Media        | Cloudflare R2 (S3-compatible)                      |
| AI service   | Python 3.12, FastAPI                               |
| Infra        | Docker Compose (dev), environments dev/stage/prod  |

## Repository layout

```
apps/            mobile (Flutter) · web (Next.js) · admin (Next.js) · api (NestJS)
services/        ai-engine (FastAPI) · media-worker · incident-processor (BullMQ)
packages/        shared-types · api-contracts · design-tokens · validation-schemas
database/        prisma schema · migrations · seeds · geography import pipeline
infrastructure/  docker · deployment · monitoring
docs/            product · architecture (+ADRs) · api · security
```

## Quick start

Prerequisites: Node 20 (`nvm use`), npm 10, Docker Desktop, Python 3.12,
Flutter 3.32 (for mobile).

```bash
cp .env.example .env          # fill in values
npm install                   # install all JS workspaces
npm run docker:up             # Postgres+PostGIS, Redis, Mailpit
npm run db:migrate            # apply migrations
npm run dev:api               # API on http://localhost:3001 (docs: /api/docs)
npm run dev:web               # Web on http://localhost:3000
npm run dev:admin             # Admin on http://localhost:3100
```

### One-command local dev (`dev.sh`)

```bash
./dev.sh start     # infra + API + web + admin + workers (idempotent)
./dev.sh status    # what's running + URLs
./dev.sh logs api  # tail a service log (.dev-run/logs/)
./dev.sh restart   # graceful stop + start
./dev.sh stop      # stop app services, docker stays up
./dev.sh stop --all  # also stop docker infra

./dev.sh open      # open web + admin + mailpit in the browser
./dev.sh ios       # boot iPhone sim + flutter run (API via localhost)
./dev.sh android   # boot Android emulator + flutter run (API via 10.0.2.2)
./dev.sh apk       # build apps/mobile/build/app/outputs/flutter-apk/app-debug.apk
./dev.sh apk --release
```

Full instructions: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).
Architecture: [`docs/architecture/ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md).
Living project memory: [`docs/OUR_INTEL_MASTER_CONTEXT.md`](docs/OUR_INTEL_MASTER_CONTEXT.md).

## License

Proprietary — see [`LICENSE`](LICENSE). Public source is available for viewing,
inspection, educational reference, security review and evaluation only. All
other rights reserved by Obozunya Larry / Spintall Network Solutions Limited.
