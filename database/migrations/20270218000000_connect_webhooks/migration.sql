-- CONNECT-12 — agent webhooks + event subscriptions.

-- Expiry-warning marker so authorization_expiring fans out exactly once.
ALTER TABLE "connect_connections"
  ADD COLUMN "expiry_warned_at" TIMESTAMPTZ;

CREATE TABLE "connect_webhooks" (
  "id"                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"              UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "agent_id"             UUID NOT NULL REFERENCES "connect_agents"("id") ON DELETE CASCADE,
  "connection_id"        UUID NOT NULL REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  "endpoint_url"         TEXT NOT NULL,
  -- sha256 of the signing secret — plaintext is returned once, never stored.
  "secret_hash"          CHAR(64) NOT NULL,
  "events"               TEXT[] NOT NULL,
  -- {countryIds?, adminAreaIds?, localityIds?, landmarkIds?, categoryKeys?, q?}
  "filters"              JSONB,
  -- include coordinates — requires locations:precise on the grant.
  "precise"              BOOLEAN NOT NULL DEFAULT FALSE,
  -- ACTIVE | DISABLED | AUTO_DISABLED (consecutive-failure circuit breaker)
  "status"               TEXT NOT NULL DEFAULT 'ACTIVE',
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "last_success_at"      TIMESTAMPTZ,
  "last_failure_at"      TIMESTAMPTZ,
  "created_at"           TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "connect_webhooks_status_idx"    ON "connect_webhooks"("status");
CREATE INDEX "connect_webhooks_user_idx"      ON "connect_webhooks"("user_id");
CREATE INDEX "connect_webhooks_conn_idx"      ON "connect_webhooks"("connection_id");

CREATE TABLE "connect_webhook_deliveries" (
  "id"              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "webhook_id"      UUID NOT NULL REFERENCES "connect_webhooks"("id") ON DELETE CASCADE,
  "event_id"        TEXT NOT NULL,            -- outbox event id (or sweep id)
  "event_type"      TEXT NOT NULL,            -- external name, e.g. report.created
  "payload"         JSONB NOT NULL,           -- the signed envelope as sent
  "status"          TEXT NOT NULL DEFAULT 'QUEUED', -- QUEUED|DELIVERED|RETRYING|FAILED
  "attempts"        INTEGER NOT NULL DEFAULT 0,
  "response_status" INTEGER,
  "error"           TEXT,
  "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "delivered_at"    TIMESTAMPTZ,
  "created_at"      TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Idempotent fan-out — an event reaches a webhook at most once per type.
CREATE UNIQUE INDEX "connect_webhook_deliveries_dedupe"
  ON "connect_webhook_deliveries"("webhook_id", "event_id", "event_type");
CREATE INDEX "connect_webhook_deliveries_due"
  ON "connect_webhook_deliveries"("status", "next_attempt_at");
CREATE INDEX "connect_webhook_deliveries_wh"
  ON "connect_webhook_deliveries"("webhook_id", "created_at" DESC);
