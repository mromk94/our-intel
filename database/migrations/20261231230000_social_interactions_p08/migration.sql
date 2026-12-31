-- Prompt 08 — reposts for feed sharing (dedup: one repost per user+report).

CREATE TABLE "reposts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reposts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reposts_user_id_report_id_key" ON "reposts"("user_id", "report_id");
CREATE INDEX "reposts_report_id_idx" ON "reposts"("report_id");
CREATE INDEX "reposts_user_id_created_at_idx" ON "reposts"("user_id", "created_at" DESC);

ALTER TABLE "reposts" ADD CONSTRAINT "reposts_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reposts" ADD CONSTRAINT "reposts_report_id_fkey"
    FOREIGN KEY ("report_id") REFERENCES "intel_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;
