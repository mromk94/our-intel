-- CreateEnum
CREATE TYPE "CharterStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "AmendmentStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "PolicyStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- AlterTable
ALTER TABLE "moderation_actions" ADD COLUMN     "charter_version_id" UUID,
ADD COLUMN     "policy_keys" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "charter_versions" (
    "id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "articles" JSONB NOT NULL,
    "effective_at" TIMESTAMPTZ,
    "published_at" TIMESTAMPTZ,
    "status" "CharterStatus" NOT NULL DEFAULT 'DRAFT',
    "change_note" TEXT,
    "authorized_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charter_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "charter_amendments" (
    "id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "proposer_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "proposed_body" TEXT,
    "status" "AmendmentStatus" NOT NULL DEFAULT 'PROPOSED',
    "decision_by_id" UUID,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_version_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "charter_amendments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "governance_policies" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "article_ref" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "PolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "charter_version_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "governance_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "charter_versions_version_key" ON "charter_versions"("version");

-- CreateIndex
CREATE INDEX "charter_versions_status_version_idx" ON "charter_versions"("status", "version");

-- CreateIndex
CREATE INDEX "charter_amendments_status_created_at_idx" ON "charter_amendments"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "governance_policies_key_key" ON "governance_policies"("key");

-- CreateIndex
CREATE INDEX "governance_policies_status_idx" ON "governance_policies"("status");

-- AddForeignKey
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_charter_version_id_fkey" FOREIGN KEY ("charter_version_id") REFERENCES "charter_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charter_versions" ADD CONSTRAINT "charter_versions_authorized_by_id_fkey" FOREIGN KEY ("authorized_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charter_amendments" ADD CONSTRAINT "charter_amendments_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "charter_versions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charter_amendments" ADD CONSTRAINT "charter_amendments_proposer_id_fkey" FOREIGN KEY ("proposer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charter_amendments" ADD CONSTRAINT "charter_amendments_decision_by_id_fkey" FOREIGN KEY ("decision_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "charter_amendments" ADD CONSTRAINT "charter_amendments_created_version_id_fkey" FOREIGN KEY ("created_version_id") REFERENCES "charter_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_policies" ADD CONSTRAINT "governance_policies_charter_version_id_fkey" FOREIGN KEY ("charter_version_id") REFERENCES "charter_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "governance_policies" ADD CONSTRAINT "governance_policies_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

