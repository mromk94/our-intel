-- CreateEnum
CREATE TYPE "JurisdictionLevel" AS ENUM ('COUNTRY', 'ADMIN_AREA', 'LOCALITY');

-- CreateEnum
CREATE TYPE "ElectionStatus" AS ENUM ('SCHEDULED', 'NOMINATIONS', 'VOTING', 'TALLYING', 'CERTIFIED', 'CHALLENGED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CandidacyStatus" AS ENUM ('NOMINATED', 'ACCEPTED', 'WITHDRAWN', 'REJECTED', 'DISQUALIFIED');

-- CreateEnum
CREATE TYPE "CommissionStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED', 'RESIGNED');

-- CreateEnum
CREATE TYPE "ChallengeStatus" AS ENUM ('OPEN', 'UPHELD', 'REJECTED');

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'ELECTORAL_ADMIN';

-- AlterEnum
ALTER TYPE "NotificationKind" ADD VALUE 'GOVERNANCE';

-- CreateTable
CREATE TABLE "community_elections" (
    "id" UUID NOT NULL,
    "level" "JurisdictionLevel" NOT NULL,
    "country_id" UUID NOT NULL,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "seats" INTEGER NOT NULL DEFAULT 1,
    "status" "ElectionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "nominations_open_at" TIMESTAMPTZ NOT NULL,
    "nominations_close_at" TIMESTAMPTZ NOT NULL,
    "voting_open_at" TIMESTAMPTZ NOT NULL,
    "voting_close_at" TIMESTAMPTZ NOT NULL,
    "created_by_id" UUID NOT NULL,
    "tally_snapshot" JSONB,
    "certified_by_id" UUID,
    "certified_at" TIMESTAMPTZ,
    "cancelled_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_elections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_candidacies" (
    "id" UUID NOT NULL,
    "election_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "statement" VARCHAR(2000),
    "status" "CandidacyStatus" NOT NULL DEFAULT 'NOMINATED',
    "decided_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_candidacies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_ballots" (
    "id" UUID NOT NULL,
    "election_id" UUID NOT NULL,
    "candidacy_id" UUID NOT NULL,
    "voter_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_ballots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sheriff_commissions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "election_id" UUID,
    "level" "JurisdictionLevel" NOT NULL,
    "country_id" UUID NOT NULL,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "status" "CommissionStatus" NOT NULL DEFAULT 'ACTIVE',
    "term_start_at" TIMESTAMPTZ NOT NULL,
    "term_ends_at" TIMESTAMPTZ NOT NULL,
    "appointed_by_id" UUID NOT NULL,
    "revoked_by_id" UUID,
    "revoked_at" TIMESTAMPTZ,
    "revoke_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sheriff_commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sheriff_actions" (
    "id" UUID NOT NULL,
    "commission_id" UUID NOT NULL,
    "action_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "jurisdiction" JSONB NOT NULL,
    "reversed_by_id" UUID,
    "reversed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sheriff_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "election_challenges" (
    "id" UUID NOT NULL,
    "election_id" UUID NOT NULL,
    "challenger_id" UUID NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "status" "ChallengeStatus" NOT NULL DEFAULT 'OPEN',
    "decision_by_id" UUID,
    "decision_note" TEXT,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_challenges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "community_elections_status_voting_close_at_idx" ON "community_elections"("status", "voting_close_at");

-- CreateIndex
CREATE INDEX "community_elections_country_id_admin_area_id_locality_id_idx" ON "community_elections"("country_id", "admin_area_id", "locality_id");

-- CreateIndex
CREATE INDEX "election_candidacies_user_id_idx" ON "election_candidacies"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "election_candidacies_election_id_user_id_key" ON "election_candidacies"("election_id", "user_id");

-- CreateIndex
CREATE INDEX "election_ballots_election_id_candidacy_id_idx" ON "election_ballots"("election_id", "candidacy_id");

-- CreateIndex
CREATE UNIQUE INDEX "election_ballots_election_id_voter_id_key" ON "election_ballots"("election_id", "voter_id");

-- CreateIndex
CREATE INDEX "sheriff_commissions_user_id_status_idx" ON "sheriff_commissions"("user_id", "status");

-- CreateIndex
CREATE INDEX "sheriff_commissions_country_id_admin_area_id_locality_id_st_idx" ON "sheriff_commissions"("country_id", "admin_area_id", "locality_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "sheriff_actions_action_id_key" ON "sheriff_actions"("action_id");

-- CreateIndex
CREATE INDEX "sheriff_actions_commission_id_created_at_idx" ON "sheriff_actions"("commission_id", "created_at");

-- CreateIndex
CREATE INDEX "election_challenges_election_id_status_idx" ON "election_challenges"("election_id", "status");

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_certified_by_id_fkey" FOREIGN KEY ("certified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidacies" ADD CONSTRAINT "election_candidacies_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidacies" ADD CONSTRAINT "election_candidacies_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_candidacies" ADD CONSTRAINT "election_candidacies_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_ballots" ADD CONSTRAINT "election_ballots_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_ballots" ADD CONSTRAINT "election_ballots_candidacy_id_fkey" FOREIGN KEY ("candidacy_id") REFERENCES "election_candidacies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_ballots" ADD CONSTRAINT "election_ballots_voter_id_fkey" FOREIGN KEY ("voter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_appointed_by_id_fkey" FOREIGN KEY ("appointed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_actions" ADD CONSTRAINT "sheriff_actions_commission_id_fkey" FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_actions" ADD CONSTRAINT "sheriff_actions_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "moderation_actions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sheriff_actions" ADD CONSTRAINT "sheriff_actions_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_challenges" ADD CONSTRAINT "election_challenges_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_challenges" ADD CONSTRAINT "election_challenges_challenger_id_fkey" FOREIGN KEY ("challenger_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_challenges" ADD CONSTRAINT "election_challenges_decision_by_id_fkey" FOREIGN KEY ("decision_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

