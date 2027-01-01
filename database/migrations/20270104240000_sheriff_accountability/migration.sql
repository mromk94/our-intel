-- PROMPT 16 — sheriff accountability: complaints, recall petitions,
-- recall elections (kind=RECALL on community_elections, recall_choice on
-- election_ballots).

-- CreateEnum
CREATE TYPE "ElectionKind" AS ENUM ('REGULAR', 'RECALL');

-- CreateEnum
CREATE TYPE "RecallChoice" AS ENUM ('RECALL', 'RETAIN');

-- CreateEnum
CREATE TYPE "RecallPetitionStatus" AS ENUM ('COLLECTING', 'QUALIFIED', 'LAPSED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "SheriffComplaintCategory" AS ENUM ('ABUSE_OF_AUTHORITY', 'SELECTIVE_MODERATION', 'RETALIATION', 'HARASSMENT', 'CORRUPTION', 'CONFLICT_OF_INTEREST', 'PRIVACY_VIOLATION', 'ELECTION_MISCONDUCT', 'REPEATED_UNJUSTIFIED_ENFORCEMENT');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('FILED', 'UNDER_REVIEW', 'AWAITING_RESPONSE', 'SUBSTANTIATED', 'DISMISSED', 'ESCALATED');

-- AlterTable
ALTER TABLE "community_elections" ADD COLUMN     "kind" "ElectionKind" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "recall_petition_id" UUID;

-- AlterTable — recall ballots carry a choice instead of a candidacy.
ALTER TABLE "election_ballots" ADD COLUMN     "recall_choice" "RecallChoice",
ALTER COLUMN "candidacy_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "recall_petitions" (
    "id" UUID NOT NULL,
    "petition_ref" TEXT NOT NULL,
    "commission_id" UUID NOT NULL,
    "initiator_id" UUID NOT NULL,
    "level" "JurisdictionLevel" NOT NULL,
    "country_id" UUID NOT NULL,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "reason" VARCHAR(2000) NOT NULL,
    "threshold" INTEGER NOT NULL,
    "status" "RecallPetitionStatus" NOT NULL DEFAULT 'COLLECTING',
    "opens_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closes_at" TIMESTAMPTZ NOT NULL,
    "qualified_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recall_petitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recall_signatures" (
    "id" UUID NOT NULL,
    "petition_id" UUID NOT NULL,
    "signer_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recall_signatures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sheriff_complaints" (
    "id" UUID NOT NULL,
    "complaint_ref" TEXT NOT NULL,
    "complainant_id" UUID NOT NULL,
    "commission_id" UUID NOT NULL,
    "level" "JurisdictionLevel" NOT NULL,
    "country_id" UUID NOT NULL,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "category" "SheriffComplaintCategory" NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "evidence" VARCHAR(4000),
    "status" "ComplaintStatus" NOT NULL DEFAULT 'FILED',
    "reviewer_id" UUID,
    "accused_response" VARCHAR(4000),
    "responded_at" TIMESTAMPTZ,
    "decision" VARCHAR(2000),
    "decision_note" VARCHAR(2000),
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sheriff_complaints_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "recall_petitions_petition_ref_key" ON "recall_petitions"("petition_ref");

-- CreateIndex
CREATE INDEX "recall_petitions_commission_id_status_idx" ON "recall_petitions"("commission_id", "status");

-- CreateIndex
CREATE INDEX "recall_petitions_status_closes_at_idx" ON "recall_petitions"("status", "closes_at");

-- CreateIndex
CREATE INDEX "recall_signatures_signer_id_idx" ON "recall_signatures"("signer_id");

-- CreateIndex
CREATE UNIQUE INDEX "recall_signatures_petition_id_signer_id_key" ON "recall_signatures"("petition_id", "signer_id");

-- CreateIndex
CREATE UNIQUE INDEX "sheriff_complaints_complaint_ref_key" ON "sheriff_complaints"("complaint_ref");

-- CreateIndex
CREATE INDEX "sheriff_complaints_commission_id_status_idx" ON "sheriff_complaints"("commission_id", "status");

-- CreateIndex
CREATE INDEX "sheriff_complaints_complainant_id_created_at_idx" ON "sheriff_complaints"("complainant_id", "created_at");

-- CreateIndex
CREATE INDEX "sheriff_complaints_status_idx" ON "sheriff_complaints"("status");

-- CreateIndex
CREATE UNIQUE INDEX "community_elections_recall_petition_id_key" ON "community_elections"("recall_petition_id");

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_recall_petition_id_fkey" FOREIGN KEY ("recall_petition_id") REFERENCES "recall_petitions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recall_petitions" ADD CONSTRAINT "recall_petitions_commission_id_fkey" FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recall_petitions" ADD CONSTRAINT "recall_petitions_initiator_id_fkey" FOREIGN KEY ("initiator_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recall_signatures" ADD CONSTRAINT "recall_signatures_petition_id_fkey" FOREIGN KEY ("petition_id") REFERENCES "recall_petitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recall_signatures" ADD CONSTRAINT "recall_signatures_signer_id_fkey" FOREIGN KEY ("signer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_complaints" ADD CONSTRAINT "sheriff_complaints_complainant_id_fkey" FOREIGN KEY ("complainant_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_complaints" ADD CONSTRAINT "sheriff_complaints_commission_id_fkey" FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_complaints" ADD CONSTRAINT "sheriff_complaints_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
