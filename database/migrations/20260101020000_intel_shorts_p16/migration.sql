-- PROMPT 16 — Intel Shorts
-- SHORT report type + linked_report_id/view_count on intel_reports,
-- video rendition ladder + captions on intel_media, intel_views view
-- dedupe, copyright/dangerous-content report reasons.

ALTER TYPE "ContentReportReason" ADD VALUE 'COPYRIGHT';
ALTER TYPE "ContentReportReason" ADD VALUE 'DANGEROUS_CONTENT';
ALTER TYPE "IntelReportType" ADD VALUE 'SHORT';

ALTER TABLE "intel_reports"
  ADD COLUMN "linked_report_id" uuid,
  ADD COLUMN "view_count" integer NOT NULL DEFAULT 0;

ALTER TABLE "intel_media"
  ADD COLUMN "caption_url" text,
  ADD COLUMN "renditions" jsonb;

ALTER TABLE "intel_reports"
  ADD CONSTRAINT "intel_reports_linked_report_id_fkey"
  FOREIGN KEY ("linked_report_id") REFERENCES "intel_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "intel_views" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "report_id" uuid NOT NULL,
  "viewer_id" uuid,
  "viewed_day" date NOT NULL,
  "watch_ms" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "intel_views_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "intel_views_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "intel_reports"("id") ON DELETE CASCADE,
  CONSTRAINT "intel_views_viewer_id_fkey" FOREIGN KEY ("viewer_id") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX "intel_views_report_id_idx" ON "intel_views"("report_id");
CREATE UNIQUE INDEX "intel_views_report_id_viewer_id_viewed_day_key"
  ON "intel_views"("report_id", "viewer_id", "viewed_day");
