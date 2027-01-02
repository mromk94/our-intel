-- CONNECT-10 — personal intel agents: recurring routines + run history.

ALTER TYPE "ConnectTaskStatus" ADD VALUE 'PAUSED';

ALTER TABLE "connect_tasks"
  ADD COLUMN "routine_kind"  TEXT,
  ADD COLUMN "name"          TEXT,
  ADD COLUMN "recurrence"    JSONB,
  ADD COLUMN "notify"        JSONB,
  ADD COLUMN "state"         JSONB,
  ADD COLUMN "last_result"   JSONB,
  ADD COLUMN "cooldown_until" TIMESTAMPTZ;

-- Due-task discovery: active routines + queued one-shots.
CREATE INDEX "connect_tasks_due_idx"
  ON "connect_tasks" ("scheduled_at")
  WHERE "status" IN ('QUEUED', 'RUNNING');

CREATE TABLE "connect_task_runs" (
  "id"          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "task_id"     UUID NOT NULL REFERENCES "connect_tasks"("id") ON DELETE CASCADE,
  "status"      TEXT NOT NULL,            -- SUCCEEDED | FAILED | SKIPPED
  "summary"     TEXT,
  "findings"    INTEGER NOT NULL DEFAULT 0,
  "notified"    INTEGER NOT NULL DEFAULT 0,
  "error"       TEXT,
  "started_at"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  "finished_at" TIMESTAMPTZ
);
CREATE INDEX "connect_task_runs_task_idx" ON "connect_task_runs"("task_id", "started_at" DESC);
