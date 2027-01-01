-- Civic rank engine (P05): holdings history + rank presentation/config
-- columns + the six-tier seed taxonomy.

CREATE TYPE "RankHoldingStatus" AS ENUM ('ACTIVE', 'SUPERSEDED', 'REVOKED');

ALTER TABLE "civic_ranks" ADD COLUMN     "accent" TEXT,
ADD COLUMN     "artwork" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "public_visible" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "updated_by_id" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "election_participations" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "evidence_reviews" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "geo_follows" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "incident_follows" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "intel_views" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "notification_deliveries" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "platform_config" ALTER COLUMN "updated_at" DROP DEFAULT;

-- AlterTable
ALTER TABLE "privileged_access_logs" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "reposts" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "rank_holdings" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "rank_id" UUID NOT NULL,
    "status" "RankHoldingStatus" NOT NULL DEFAULT 'ACTIVE',
    "rank_version" INTEGER NOT NULL,
    "satisfied" JSONB,
    "earned_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "superseded_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "revoked_by_id" UUID,
    "revokeReason" TEXT,

    CONSTRAINT "rank_holdings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "rank_holdings_user_id_status_idx" ON "rank_holdings"("user_id", "status");

-- CreateIndex
CREATE INDEX "rank_holdings_rank_id_status_idx" ON "rank_holdings"("rank_id", "status");

ALTER TABLE "civic_ranks" ADD CONSTRAINT "civic_ranks_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_holdings" ADD CONSTRAINT "rank_holdings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_holdings" ADD CONSTRAINT "rank_holdings_rank_id_fkey" FOREIGN KEY ("rank_id") REFERENCES "civic_ranks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rank_holdings" ADD CONSTRAINT "rank_holdings_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed taxonomy — configurable ranks; criteria are machine-evaluable and
-- deliberately NOT points-only: quality, trust, tenure and diversity gates.
INSERT INTO civic_ranks (id, key, name, description, position, criteria, icon, artwork, accent, version)
VALUES
  (gen_random_uuid(), 'witness',   'Witness',   'First verified steps as a civic contributor.', 1,
   '{"minPoints":10,"minQualifyingReports":1}', 'rank-witness', 'art/witness', '#8e9aaf', 1),
  (gen_random_uuid(), 'observer',  'Observer',  'Consistent contributor building a record.', 2,
   '{"minPoints":30,"minQualifyingReports":3,"minAccountDays":5}', 'rank-observer', 'art/observer', '#7f8fa6', 1),
  (gen_random_uuid(), 'pathfinder','Pathfinder','Proven reporting with community verification.', 3,
   '{"minPoints":80,"minQualifyingReports":8,"minValidated":3,"minTrust":"DEVELOPING","minAccountDays":14,"minDistinctTypes":2}', 'rank-pathfinder', 'art/pathfinder', '#5d8aa8', 1),
  (gen_random_uuid(), 'vanguard',  'Vanguard',  'Sustained quality and demonstrated reliability.', 4,
   '{"minPoints":200,"minQualifyingReports":15,"minValidated":8,"minTrust":"ESTABLISHED","minAccountDays":30,"minDistinctTypes":3,"minCorroborations":3}', 'rank-vanguard', 'art/vanguard', '#3a7ca5', 1),
  (gen_random_uuid(), 'luminary',  'Luminary',  'Distinguished record of trusted civic contribution.', 5,
   '{"minPoints":500,"minQualifyingReports":30,"minValidated":20,"minTrust":"RELIABLE","minAccountDays":90,"minDistinctTypes":4,"minCorroborations":8,"minCorrections":2}', 'rank-luminary', 'art/luminary', '#2f6690', 1),
  (gen_random_uuid(), 'legacy',    'Legacy',    'The platform\u2019s most trusted civic contributors.', 6,
   '{"minPoints":1200,"minQualifyingReports":60,"minValidated":40,"minTrust":"HIGHLY_RELIABLE","minAccountDays":180,"minDistinctTypes":5,"minCorroborations":15,"minCorrections":4}', 'rank-legacy', 'art/legacy', '#16425b', 1);
