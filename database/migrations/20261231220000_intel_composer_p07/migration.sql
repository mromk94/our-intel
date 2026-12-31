-- Prompt 07 — intel composer & media pipeline
-- Drafts can exist before location/category are chosen; publish validation
-- enforces them at the DRAFT -> PUBLISHED transition.

ALTER TABLE "intel_reports" ALTER COLUMN "public_location" DROP NOT NULL;
ALTER TABLE "intel_reports" ALTER COLUMN "country_id" DROP NOT NULL;
ALTER TABLE "intel_reports" ADD COLUMN "address_text" TEXT;

ALTER TABLE "intel_subcategories" ADD COLUMN "position" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "intel_media"
  ADD COLUMN "storage_key" TEXT,
  ADD COLUMN "mime_type" TEXT,
  ADD COLUMN "byte_size" INTEGER,
  ADD COLUMN "sha256" CHAR(64);
