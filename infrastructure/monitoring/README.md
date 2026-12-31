# Monitoring

Observability configuration (dashboards, alerts, error reporting, uptime
checks, queue monitoring) will live here.

Baseline health endpoints already available:

- API: `GET /api/v1/health`, `GET /api/v1/health/ready`
- AI engine: `GET /health`, `GET /ready`
- Workers: `GET /health` on `MEDIA_WORKER_PORT` / `INCIDENT_PROCESSOR_PORT`
