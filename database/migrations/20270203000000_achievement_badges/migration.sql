-- CreateEnum
CREATE TYPE "BadgeCategory" AS ENUM ('CONTRIBUTION', 'VALIDATION', 'COMMUNITY', 'CONSISTENCY', 'CULTURAL_HERITAGE', 'DISTINCTION', 'LEGACY', 'SEASONAL');

-- CreateEnum
CREATE TYPE "BadgeAwardStatus" AS ENUM ('ACTIVE', 'HISTORICAL', 'EXPIRED', 'REVOKED');

-- CreateTable
CREATE TABLE "badges" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" "BadgeCategory" NOT NULL,
    "artwork" JSONB,
    "criteria" JSONB,
    "issuing_authority" TEXT NOT NULL DEFAULT 'system',
    "country_id" UUID,
    "unique_title" BOOLEAN NOT NULL DEFAULT false,
    "allow_multiple" BOOLEAN NOT NULL DEFAULT false,
    "expires_after_days" INTEGER,
    "active_from" TIMESTAMPTZ,
    "active_to" TIMESTAMPTZ,
    "public_visible" BOOLEAN NOT NULL DEFAULT true,
    "reveal_revoked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "badges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "badge_awards" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "badge_id" UUID NOT NULL,
    "status" "BadgeAwardStatus" NOT NULL DEFAULT 'ACTIVE',
    "badge_version" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence" JSONB,
    "country_id" UUID,
    "issuing_event" JSONB,
    "issued_by_id" UUID,
    "issued_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ,
    "ended_at" TIMESTAMPTZ,
    "revoked_by_id" UUID,
    "revoke_reason" TEXT,

    CONSTRAINT "badge_awards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "badges_key_key" ON "badges"("key");

-- CreateIndex
CREATE INDEX "badges_category_active_idx" ON "badges"("category", "active");

-- CreateIndex
CREATE INDEX "badge_awards_user_id_status_idx" ON "badge_awards"("user_id", "status");

-- CreateIndex
CREATE INDEX "badge_awards_badge_id_status_idx" ON "badge_awards"("badge_id", "status");

-- CreateIndex
CREATE INDEX "badge_awards_badge_id_country_id_idx" ON "badge_awards"("badge_id", "country_id");

-- AddForeignKey
ALTER TABLE "badges" ADD CONSTRAINT "badges_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badges" ADD CONSTRAINT "badges_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_badge_id_fkey" FOREIGN KEY ("badge_id") REFERENCES "badges"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_issued_by_id_fkey" FOREIGN KEY ("issued_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "badge_awards" ADD CONSTRAINT "badge_awards_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed badge definitions — artwork refs are data, not code.
INSERT INTO "badges" ("id","key","name","description","category","artwork","criteria","issuing_authority","unique_title","expires_after_days","public_visible","version","active")
VALUES
(gen_random_uuid(),'first-verified','First Verified','Your first independently validated report.','VALIDATION',
 '{"active":"art/badges/first-verified","historical":"art/badges/first-verified-h","expired":"art/badges/first-verified-e","revoked":"art/badges/first-verified-r"}'::jsonb,
 '{"minValidated":1}'::jsonb,'system',false,NULL,true,1,true),
(gen_random_uuid(),'community-voice','Community Voice','Sustained qualifying reporting for your community.','COMMUNITY',
 '{"active":"art/badges/community-voice","historical":"art/badges/community-voice-h","expired":"art/badges/community-voice-e","revoked":"art/badges/community-voice-r"}'::jsonb,
 '{"minQualifyingReports":5}'::jsonb,'system',false,NULL,true,1,true),
(gen_random_uuid(),'steady-hand','Steady Hand','A full week of consecutive contribution days.','CONSISTENCY',
 '{"active":"art/badges/steady-hand","historical":"art/badges/steady-hand-h","expired":"art/badges/steady-hand-e","revoked":"art/badges/steady-hand-r"}'::jsonb,
 '{"minStreak":7}'::jsonb,'system',false,NULL,true,1,true),
(gen_random_uuid(),'community-champion','Community Champion','A jurisdictional community title, awarded by the platform.','DISTINCTION',
 '{"active":"art/badges/community-champion","historical":"art/badges/community-champion-h","expired":"art/badges/community-champion-e","revoked":"art/badges/community-champion-r"}'::jsonb,
 NULL,'platform',true,30,true,1,true);
