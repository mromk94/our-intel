-- CONNECT-07: report authoring provenance — server-stamped only.
CREATE TYPE "ReportProvenance" AS ENUM (
  'HUMAN', 'AI_ASSISTED', 'AI_PREPARED_HUMAN_APPROVED', 'AGENT_SUBMITTED'
);
ALTER TABLE "intel_reports"
  ADD COLUMN "authored_via" "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN "author_agent_id" UUID;
ALTER TABLE "intel_reports"
  ADD CONSTRAINT "intel_reports_author_agent_id_fkey"
  FOREIGN KEY ("author_agent_id") REFERENCES "connect_agents"("id") ON DELETE SET NULL;
CREATE INDEX "intel_reports_author_agent_id_idx" ON "intel_reports"("author_agent_id");
