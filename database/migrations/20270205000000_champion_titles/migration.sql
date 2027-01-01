-- CreateEnum
CREATE TYPE "ChampionPeriodKind" AS ENUM ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ChampionTermStatus" AS ENUM ('UPCOMING', 'ACTIVE', 'COMPLETED', 'HISTORICAL', 'REVOKED');

-- CreateTable
CREATE TABLE "distinction_titles" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "period_kind" "ChampionPeriodKind" NOT NULL DEFAULT 'MONTHLY',
    "custom_days" INTEGER,
    "criteria" JSONB,
    "artwork" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" UUID,

    CONSTRAINT "distinction_titles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "champion_terms" (
    "id" UUID NOT NULL,
    "title_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "status" "ChampionTermStatus" NOT NULL DEFAULT 'UPCOMING',
    "scope" "LeaderboardScope" NOT NULL,
    "scope_id" UUID NOT NULL,
    "jurisdiction" JSONB,
    "period_start" TIMESTAMPTZ NOT NULL,
    "period_end" TIMESTAMPTZ NOT NULL,
    "term_start" TIMESTAMPTZ NOT NULL,
    "term_end" TIMESTAMPTZ NOT NULL,
    "ranking_snapshot" JSONB,
    "evidence" JSONB,
    "award_event" JSONB,
    "awarded_by_id" UUID,
    "title_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "revoked_by_id" UUID,
    "revoke_reason" TEXT,

    CONSTRAINT "champion_terms_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "distinction_titles_key_key" ON "distinction_titles"("key");

-- CreateIndex
CREATE INDEX "champion_terms_scope_scope_id_status_idx" ON "champion_terms"("scope", "scope_id", "status");

-- CreateIndex
CREATE INDEX "champion_terms_user_id_status_idx" ON "champion_terms"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "champion_terms_title_id_scope_scope_id_period_start_key" ON "champion_terms"("title_id", "scope", "scope_id", "period_start");

-- AddForeignKey
ALTER TABLE "distinction_titles" ADD CONSTRAINT "distinction_titles_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "champion_terms" ADD CONSTRAINT "champion_terms_title_id_fkey" FOREIGN KEY ("title_id") REFERENCES "distinction_titles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "champion_terms" ADD CONSTRAINT "champion_terms_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "champion_terms" ADD CONSTRAINT "champion_terms_awarded_by_id_fkey" FOREIGN KEY ("awarded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "champion_terms" ADD CONSTRAINT "champion_terms_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed the featured distinction — monthly Community Champion.
INSERT INTO "distinction_titles" ("id","key","name","description","period_kind","criteria","artwork","version","active")
VALUES
(gen_random_uuid(),'community-champion','Community Champion',
 'Recognizes the leading contributor of a jurisdiction for the period.',
 'MONTHLY',
 '{"minPoints":10,"minQualifyingContributions":1,"minValidated":0,"minTrust":"NEW_RECORD","tieBreakers":["qualifying","earliest","handle"]}'::jsonb,
 '{"active":"art/titles/champion","historical":"art/titles/champion-h","revoked":"art/titles/champion-r"}'::jsonb,
 1,true);
