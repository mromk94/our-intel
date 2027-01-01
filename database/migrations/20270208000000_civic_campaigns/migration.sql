CREATE TYPE "CampaignType" AS ENUM ('MONTHLY_SEASON', 'QUARTERLY_AWARDS', 'NATIONAL_CAMPAIGN', 'REGIONAL_CAMPAIGN', 'LOCAL_COMPETITION', 'CULTURAL_HERITAGE', 'AWARENESS_CAMPAIGN');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED');
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "type" "CampaignType" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "scope" "LeaderboardScope" NOT NULL DEFAULT 'GLOBAL',
    "country_id" UUID,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "eligibility" JSONB,
    "scoring" JSONB,
    "point_multiplier" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "rank_by" TEXT NOT NULL DEFAULT 'points',
    "winner_count" INTEGER NOT NULL DEFAULT 3,
    "winner_badge_key" TEXT,
    "participant_badge_key" TEXT,
    "visibility" TEXT NOT NULL DEFAULT 'PUBLIC',
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_entries" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "rank" INTEGER NOT NULL,
    "qualifying_count" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_awards" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "rank" INTEGER NOT NULL,
    "badge_award_id" UUID,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_awards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_key_key" ON "campaigns"("key");

-- CreateIndex
CREATE INDEX "campaigns_status_starts_at_idx" ON "campaigns"("status", "starts_at");

-- CreateIndex
CREATE INDEX "campaigns_type_status_idx" ON "campaigns"("type", "status");

-- CreateIndex
CREATE INDEX "campaign_entries_campaign_id_rank_idx" ON "campaign_entries"("campaign_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_entries_campaign_id_user_id_key" ON "campaign_entries"("campaign_id", "user_id");

-- CreateIndex
CREATE INDEX "campaign_awards_campaign_id_rank_idx" ON "campaign_awards"("campaign_id", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_awards_campaign_id_user_id_key" ON "campaign_awards"("campaign_id", "user_id");

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_entries" ADD CONSTRAINT "campaign_entries_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_entries" ADD CONSTRAINT "campaign_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_awards" ADD CONSTRAINT "campaign_awards_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_awards" ADD CONSTRAINT "campaign_awards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Seeds: campaign badges (criteria NULL → campaign-engine issued only,
-- allowMultiple — seasons repeat) + one live example campaign.

INSERT INTO "badges" ("id","key","name","description","category","artwork","issuing_authority","allow_multiple","version") VALUES
(gen_random_uuid(),'campaign-winner','Campaign Winner','Finished top of a community campaign.','DISTINCTION','{"active":"art/badges/campaign-winner","historical":"art/badges/campaign-winner-h","expired":"art/badges/campaign-winner-e","revoked":"art/badges/campaign-winner-r"}','platform',true,1),
(gen_random_uuid(),'campaign-participant','Campaign Participant','Took part in a community campaign.','COMMUNITY','{"active":"art/badges/campaign-participant","historical":"art/badges/campaign-participant-h","expired":"art/badges/campaign-participant-e","revoked":"art/badges/campaign-participant-r"}','platform',true,1),
(gen_random_uuid(),'season-champion','Season Champion','Top contributor of a monthly contribution season.','SEASONAL','{"active":"art/badges/season-champion","historical":"art/badges/season-champion-h","expired":"art/badges/season-champion-e","revoked":"art/badges/season-champion-r"}','platform',true,1);

INSERT INTO "campaigns" ("id","key","type","name","description","scope","starts_at","ends_at","scoring","point_multiplier","rank_by","winner_count","winner_badge_key","participant_badge_key","status") VALUES
(gen_random_uuid(),'season-2027-01','MONTHLY_SEASON','January Season','The January contribution season — a month of steady, verified community reporting.','GLOBAL','2027-01-01T00:00:00Z','2027-02-01T00:00:00Z',NULL,1.0,'points',3,'season-champion','campaign-participant','ACTIVE');
