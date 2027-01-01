-- Civic reputation economy foundation (PROMPT cycle 2, P02).
-- Contribution ledger + append-only point ledger + balance projection.

CREATE TYPE "ContributionType" AS ENUM ('REPORT_SUBMITTED', 'REPORT_VALIDATED', 'REPORT_CORROBORATED', 'REPORT_CONFIRMED_USEFUL', 'VALIDATION_CONFIRMED', 'CORRECTION_ACCEPTED', 'COMMUNITY_CONTRIBUTION', 'CIVIC_MISSION_COMPLETED', 'COMMUNITY_MILESTONE');

-- CreateEnum
CREATE TYPE "ContributionStatus" AS ENUM ('RECORDED', 'EVALUATED', 'VOIDED');

-- CreateEnum
CREATE TYPE "ContributionQuality" AS ENUM ('PENDING', 'STANDARD', 'HIGH_QUALITY', 'DISPUTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PointTransactionType" AS ENUM ('EARNED', 'BONUS', 'ADJUSTMENT', 'REVERSAL', 'ADMIN_CORRECTION');

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'REPUTATION';

CREATE TABLE "civic_contributions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "contribution_type" "ContributionType" NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "country_id" UUID,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "status" "ContributionStatus" NOT NULL DEFAULT 'RECORDED',
    "quality" "ContributionQuality" NOT NULL DEFAULT 'PENDING',
    "base_points" INTEGER NOT NULL DEFAULT 0,
    "awarded_points" INTEGER NOT NULL DEFAULT 0,
    "rule_version" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "metadata" JSONB,
    "evaluated_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "civic_contributions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "intel_point_transactions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "contribution_id" UUID,
    "amount" INTEGER NOT NULL,
    "transaction_type" "PointTransactionType" NOT NULL,
    "description" TEXT,
    "rule_version" TEXT NOT NULL,
    "reversal_of_id" UUID,
    "idempotency_key" TEXT NOT NULL,
    "actor_ref" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "intel_point_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "civic_ranks" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "criteria" JSONB NOT NULL,
    "icon" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "civic_ranks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reputation_accounts" (
    "user_id" UUID NOT NULL,
    "lifetime_earned" INTEGER NOT NULL DEFAULT 0,
    "available_points" INTEGER NOT NULL DEFAULT 0,
    "trust_score" INTEGER NOT NULL DEFAULT 0,
    "rank_id" UUID,
    "rank_since" TIMESTAMPTZ,
    "qualifying_reports" INTEGER NOT NULL DEFAULT 0,
    "validated_reports" INTEGER NOT NULL DEFAULT 0,
    "confirmed_validations" INTEGER NOT NULL DEFAULT 0,
    "accepted_corrections" INTEGER NOT NULL DEFAULT 0,
    "current_streak" INTEGER NOT NULL DEFAULT 0,
    "last_contribution_at" TIMESTAMPTZ,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "reputation_accounts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "reputation_rules" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "reputation_rules_pkey" PRIMARY KEY ("key")
);

-- CreateIndex

CREATE UNIQUE INDEX "civic_contributions_idempotency_key_key" ON "civic_contributions"("idempotency_key");

-- CreateIndex
CREATE INDEX "civic_contributions_user_id_created_at_idx" ON "civic_contributions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "civic_contributions_source_type_source_id_idx" ON "civic_contributions"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "civic_contributions_country_id_created_at_idx" ON "civic_contributions"("country_id", "created_at");

-- CreateIndex
CREATE INDEX "civic_contributions_contribution_type_status_idx" ON "civic_contributions"("contribution_type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "intel_point_transactions_idempotency_key_key" ON "intel_point_transactions"("idempotency_key");

-- CreateIndex
CREATE INDEX "intel_point_transactions_user_id_created_at_idx" ON "intel_point_transactions"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "intel_point_transactions_contribution_id_idx" ON "intel_point_transactions"("contribution_id");

-- CreateIndex
CREATE INDEX "intel_point_transactions_reversal_of_id_idx" ON "intel_point_transactions"("reversal_of_id");

-- CreateIndex
CREATE UNIQUE INDEX "civic_ranks_key_key" ON "civic_ranks"("key");

ALTER TABLE "civic_contributions" ADD CONSTRAINT "civic_contributions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "civic_contributions" ADD CONSTRAINT "civic_contributions_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "civic_contributions" ADD CONSTRAINT "civic_contributions_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "civic_contributions" ADD CONSTRAINT "civic_contributions_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_point_transactions" ADD CONSTRAINT "intel_point_transactions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_point_transactions" ADD CONSTRAINT "intel_point_transactions_contribution_id_fkey" FOREIGN KEY ("contribution_id") REFERENCES "civic_contributions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_point_transactions" ADD CONSTRAINT "intel_point_transactions_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "intel_point_transactions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reputation_accounts" ADD CONSTRAINT "reputation_accounts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reputation_accounts" ADD CONSTRAINT "reputation_accounts_rank_id_fkey" FOREIGN KEY ("rank_id") REFERENCES "civic_ranks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reputation_rules" ADD CONSTRAINT "reputation_rules_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
