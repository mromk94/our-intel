-- Prompt 11 — media intelligence: processing provenance per attachment.
-- `renditions` already stores the derivative ladder; this records how and
-- when derivatives were produced (pipeline, EXIF policy, tool versions).
ALTER TABLE "intel_media" ADD COLUMN "processing_meta" JSONB;
