-- Reward rules + anti-farming flags + v2 quality classification (P03).

CREATE TYPE "ReputationFlagType" AS ENUM ('RATE_SPIKE', 'RECIPROCAL_VALIDATION', 'DUPLICATE_SUBMISSION', 'SOURCE_CAP_TRIP', 'OTHER');

-- CreateEnum
CREATE TYPE "ReputationFlagStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'DISMISSED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ContributionQuality" ADD VALUE 'QUALIFIED';
ALTER TYPE "ContributionQuality" ADD VALUE 'VALIDATED';
ALTER TYPE "ContributionQuality" ADD VALUE 'CORROBORATED';
ALTER TYPE "ContributionQuality" ADD VALUE 'CONFIRMED_USEFUL';
ALTER TYPE "ContributionQuality" ADD VALUE 'REVERSED';

CREATE TABLE "reputation_flags" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "flag_type" "ReputationFlagType" NOT NULL,
    "status" "ReputationFlagStatus" NOT NULL DEFAULT 'OPEN',
    "details" JSONB,
    "dedupe_key" TEXT NOT NULL,
    "resolved_by_id" UUID,
    "resolved_at" TIMESTAMPTZ,
    "resolution" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "reputation_flags_dedupe_key_key" ON "reputation_flags"("dedupe_key");

-- CreateIndex
CREATE INDEX "reputation_flags_user_id_status_idx" ON "reputation_flags"("user_id", "status");

-- CreateIndex
CREATE INDEX "reputation_flags_flag_type_status_idx" ON "reputation_flags"("flag_type", "status");

ALTER TABLE "reputation_flags" ADD CONSTRAINT "reputation_flags_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reputation_flags" ADD CONSTRAINT "reputation_flags_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
