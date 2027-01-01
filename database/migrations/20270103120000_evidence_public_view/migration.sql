-- Evidence uploader opt-out — when false, the item is hidden from public viewers.
ALTER TABLE "intel_evidence" ADD COLUMN "allow_public_view" BOOLEAN NOT NULL DEFAULT true;
