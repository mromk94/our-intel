-- Resumable (S3 multipart) upload session state — uploadId + part layout,
-- cleared once the upload completes or aborts.
ALTER TABLE "intel_media" ADD COLUMN "upload_meta" JSONB;
