# Security baseline — Prompt 01

This platform handles potentially sensitive civic data (election reports,
anonymous contributions, precise locations). Security is architectural, not a
patch — the full audit is Prompt 14; these are the locked foundations.

## Secrets

- No credentials in source control, ever. `.env*` ignored except `*.example`
  placeholders.
- Per-environment secrets via env vars / secrets manager (ADR-0004).
- Boot-time env validation rejects placeholder secrets outside development.

## API surface

- `helmet` headers, `compression`, strict CORS allowlist (`CORS_ORIGINS`).
- Global `ValidationPipe` — whitelist + `forbidNonWhitelisted`.
- Auth/authorization land in Prompt 06 (JWT + refresh rotation + guards);
  rate limiting lands with it (`@nestjs/throttler` + Redis).
- Request ids on every log line and response envelope for auditability.
- Pino redaction: `authorization`, `cookie`, `set-cookie` headers never logged.

## Privacy boundaries (locked early)

- Public vs restricted location geometry are separate fields/entities —
  exact coordinates are never a publishing requirement and never appear in
  public API payloads.
- Anonymous display is a property of the report, not the absence of an author
  row — author identity stays protected server-side.
- Audit logs are first-class entities (Prompt 04 schema), and privileged
  access to restricted data requires justification (Prompt 13).

## Media

- Direct-to-R2 signed uploads only (no files through the API process);
  type/size/integrity validation and no executable uploads (Prompt 07).

## Reporting

Vulnerability reports: open a private security advisory or contact the
maintainers — do not file public issues for live vulnerabilities.
