-- Prompt 10: typed confirmations, evidence provenance + review history,
-- escalation kinds on verification reviews.

CREATE TYPE "ConfirmationType" AS ENUM (
  'FIRSTHAND_EYEWITNESS', 'INDEPENDENT_OBSERVER', 'SUPPORTING_EVIDENCE',
  'SECONDHAND_INFORMATION', 'CONFLICTING_ACCOUNT');

CREATE TYPE "VerificationReviewKind" AS ENUM (
  'SENSITIVE_CATEGORY', 'DISPUTED_SIGNAL', 'PRIVACY_VIOLATION',
  'APPEAL', 'AI_FLAG', 'MANUAL');

ALTER TABLE "intel_confirmations"
  ADD COLUMN "type" "ConfirmationType" NOT NULL DEFAULT 'SECONDHAND_INFORMATION',
  ADD COLUMN "note" TEXT;

ALTER TABLE "intel_evidence"
  ADD COLUMN "storage_key" TEXT,
  ADD COLUMN "mime_type" TEXT,
  ADD COLUMN "byte_size" INTEGER,
  ADD COLUMN "sha256" CHAR(64);

ALTER TABLE "verification_reviews"
  ADD COLUMN "kind" "VerificationReviewKind" NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN "priority" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "evidence_reviews" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "evidence_id" UUID NOT NULL,
  "reviewer_id" UUID,
  "from_status" "EvidenceStatus" NOT NULL,
  "to_status" "EvidenceStatus" NOT NULL,
  "notes" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "evidence_reviews_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "evidence_reviews_evidence_id_fkey" FOREIGN KEY ("evidence_id")
    REFERENCES "intel_evidence"("id") ON DELETE CASCADE,
  CONSTRAINT "evidence_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id")
    REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX "intel_evidence_sha256_idx" ON "intel_evidence"("sha256");
CREATE INDEX "evidence_reviews_evidence_id_created_at_idx"
  ON "evidence_reviews"("evidence_id", "created_at");

DROP INDEX IF EXISTS "verification_reviews_status_created_at_idx";
CREATE INDEX "verification_reviews_status_priority_created_at_idx"
  ON "verification_reviews"("status", "priority" DESC, "created_at");
