-- CONNECT-08 — the corroboration stack: labelled agent assessments,
-- the independent-source registry, confirmation provenance, and the
-- corroboration-request flag. None of it can manufacture credibility.

CREATE TYPE "AssessmentStance" AS ENUM ('SUPPORTS', 'CONTRADICTS', 'INCONCLUSIVE', 'NEEDS_INFO');
CREATE TYPE "SourceRelationship" AS ENUM ('SUPPORTS', 'CONTRADICTS', 'CONTEXT');

CREATE TABLE "agent_assessments" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "report_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "connection_id" UUID,
    "summary" TEXT NOT NULL,
    "findings" JSONB NOT NULL DEFAULT '{}',
    "stance" "AssessmentStance" NOT NULL DEFAULT 'INCONCLUSIVE',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "agent_assessments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "agent_assessments_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "intel_reports"("id") ON DELETE CASCADE,
    CONSTRAINT "agent_assessments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
    CONSTRAINT "agent_assessments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE,
    CONSTRAINT "agent_assessments_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL
);
CREATE INDEX "agent_assessments_report_id_created_at_idx" ON "agent_assessments"("report_id", "created_at");
CREATE INDEX "agent_assessments_agent_id_created_at_idx" ON "agent_assessments"("agent_id", "created_at");

CREATE TABLE "independent_sources" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "report_id" UUID NOT NULL,
    "submitted_by_id" UUID NOT NULL,
    "agent_id" UUID,
    "connection_id" UUID,
    "url" TEXT NOT NULL,
    "url_key" TEXT NOT NULL,
    "publisher" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ,
    "retrieved_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "excerpt" TEXT NOT NULL,
    "relationship" "SourceRelationship" NOT NULL DEFAULT 'SUPPORTS',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "independent_sources_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "independent_sources_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "intel_reports"("id") ON DELETE CASCADE,
    CONSTRAINT "independent_sources_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE CASCADE,
    CONSTRAINT "independent_sources_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE SET NULL,
    CONSTRAINT "independent_sources_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL
);
CREATE UNIQUE INDEX "independent_sources_report_id_url_key_key" ON "independent_sources"("report_id", "url_key");
CREATE INDEX "independent_sources_report_id_created_at_idx" ON "independent_sources"("report_id", "created_at");
CREATE INDEX "independent_sources_agent_id_idx" ON "independent_sources"("agent_id");

ALTER TABLE "intel_confirmations" ADD COLUMN "via_agent_id" UUID;
ALTER TABLE "intel_confirmations" ADD CONSTRAINT "intel_confirmations_via_agent_id_fkey"
    FOREIGN KEY ("via_agent_id") REFERENCES "connect_agents"("id") ON DELETE SET NULL;
CREATE INDEX "intel_confirmations_via_agent_id_idx" ON "intel_confirmations"("via_agent_id");

ALTER TABLE "intel_reports" ADD COLUMN "corroboration_requested_at" TIMESTAMPTZ;
