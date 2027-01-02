-- CONNECT-13 — developer portal: developer profiles, applications,
-- per-request usage rollups for analytics.

-- Developer identity — a user opts into building on CONNECT.
CREATE TABLE "connect_developers" (
  "id"             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"        UUID NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "org_name"       TEXT NOT NULL,
  "website"        TEXT,
  "support_email"  TEXT,
  -- ACTIVE | SUSPENDED (staff) — suspended devs can't register/edit apps
  "status"         TEXT NOT NULL DEFAULT 'ACTIVE',
  -- Staff verification — required to promote an app to PRODUCTION.
  "verified_at"    TIMESTAMPTZ,
  "verified_by_id" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at"     TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A developer's product — the container agents (OAuth clients) attach to.
CREATE TABLE "connect_applications" (
  "id"               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "developer_id"     UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "name"             TEXT NOT NULL,
  "description"      TEXT,
  "website"          TEXT,
  "logo_url"         TEXT,
  "category"         TEXT NOT NULL DEFAULT 'other',
  -- The scope ceiling the app declares — agents request within this set.
  "requested_scopes" TEXT[] NOT NULL DEFAULT '{}',
  -- Redirect-URI ceiling — attached agents' allowlists must be a subset
  -- when non-empty; empty = unconstrained.
  "redirect_uris"    TEXT[] NOT NULL DEFAULT '{}',
  -- DEVELOPMENT | PRODUCTION — production requires a verified developer.
  "environment"      TEXT NOT NULL DEFAULT 'DEVELOPMENT',
  -- ACTIVE | SUSPENDED — suspension cascades to attached agents.
  "status"           TEXT NOT NULL DEFAULT 'ACTIVE',
  "status_reason"    TEXT,
  "status_by_id"     UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "rate_limit_per_min" INTEGER,
  "created_at"       TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "connect_applications_dev_idx" ON "connect_applications"("developer_id");
CREATE INDEX "connect_applications_status_idx" ON "connect_applications"("status");

ALTER TABLE "connect_agents"
  ADD COLUMN "application_id" UUID REFERENCES "connect_applications"("id") ON DELETE SET NULL;
CREATE INDEX "connect_agents_app_idx" ON "connect_agents"("application_id");

-- Hourly per-endpoint rollup of agent-plane requests — powers the dev
-- dashboard analytics without retaining per-request rows.
CREATE TABLE "connect_usage_counters" (
  "id"       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "agent_id" UUID NOT NULL REFERENCES "connect_agents"("id") ON DELETE CASCADE,
  "bucket"   TIMESTAMPTZ NOT NULL,           -- truncated to the hour
  "endpoint" TEXT NOT NULL,                  -- 'METHOD /route/template'
  "ok"       INTEGER NOT NULL DEFAULT 0,
  "fail"     INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX "connect_usage_uniq"
  ON "connect_usage_counters"("agent_id", "bucket", "endpoint");
CREATE INDEX "connect_usage_agent_idx" ON "connect_usage_counters"("agent_id", "bucket");
