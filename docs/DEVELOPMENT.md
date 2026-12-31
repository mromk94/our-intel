# Development setup

## Prerequisites

| Tool    | Required  | Check                 |
| ------- | --------- | --------------------- |
| Node.js | 20.x      | `nvm use` (`.nvmrc`)  |
| npm     | 10.x      | `npm --version`       |
| Docker  | latest    | `docker info`         |
| Python  | 3.12      | `python3 --version`   |
| Flutter | 3.32      | `flutter --version`   |

## 1. Configure environment

```bash
cp .env.example .env
```

The defaults work out of the box against local Docker services. Replace the
JWT secrets before running anything beyond your laptop.

## 2. Install dependencies

```bash
npm install
```

## 3. Start infrastructure

```bash
open -a Docker            # if the daemon isn't running (macOS)
npm run docker:up         # Postgres+PostGIS :5432, Redis :6379, Mailpit :8025
npm run docker:logs       # optional: watch startup
```

## 4. Migrate the database

```bash
npm run db:migrate        # applies migrations (prisma migrate dev)
npm run db:seed           # optional — validates connectivity (no data yet)
```

## 5. Run the applications

```bash
npm run dev:api           # http://localhost:3001  (docs: /api/docs)
npm run dev:web           # http://localhost:3000
npm run dev:admin         # http://localhost:3100
npm run dev:media-worker  # BullMQ worker, health :3020/health
npm run dev:incident-processor  # health :3021/health
```

AI engine:

```bash
cd services/ai-engine
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000   # /health, /docs
pytest                                       # tests
```

Mobile:

```bash
cd apps/mobile
flutter pub get
flutter run --dart-define=API_URL=http://localhost:3001/api
# Android emulator must use: --dart-define=API_URL=http://10.0.2.2:3001/api
flutter test
```

## 6. Verify the foundation

- `curl http://localhost:3001/api/v1/health` → `status: ok` when Postgres +
  Redis are up.
- Web and admin home pages render the same health status — that's the
  client↔API connectivity proof.
- `npm test` at root runs workspace tests; `npm run typecheck` typechecks all.

## Useful commands

```bash
npm run docker:down       # stop infra
npm run db:studio         # Prisma Studio
npm run lint              # lint all workspaces
npm run format            # prettier write
```

## Troubleshooting

- **`DATABASE_URL is required`** — `.env` missing at repo root.
- **PostGIS errors on migrate** — confirm you started the `postgis/postgis`
  compose service, not a plain postgres container.
- **Port already in use** — change `API_PORT`/`WEB_PORT`/`ADMIN_PORT` in `.env`.
