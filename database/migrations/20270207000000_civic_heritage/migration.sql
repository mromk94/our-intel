CREATE TYPE "ProgrammeCategory" AS ENUM ('ROOTS_COLLECTION', 'WATCHFUL_CITY', 'BUILDERS_SEASON', 'KNOWLEDGE_KEEPERS', 'HERITAGE_MONTH', 'PEOPLES_RECORD');

-- CreateEnum
CREATE TYPE "ContentReview" AS ENUM ('DRAFT', 'REVIEWED', 'REJECTED');
CREATE TABLE "civic_programmes" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "category" "ProgrammeCategory" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "completion_badge_id" UUID,
    "active_from" TIMESTAMPTZ,
    "active_to" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "civic_programmes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programme_localizations" (
    "id" UUID NOT NULL,
    "programme_id" UUID NOT NULL,
    "country_id" UUID,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "motif" TEXT,
    "palette" JSONB,
    "review_status" "ContentReview" NOT NULL DEFAULT 'DRAFT',
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "review_note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "programme_localizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "programme_missions" (
    "id" UUID NOT NULL,
    "programme_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "safety_note" TEXT NOT NULL,
    "requirements" JSONB NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "programme_missions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mission_completions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "mission_id" UUID NOT NULL,
    "evidence" JSONB,
    "completed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mission_completions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "community_milestones" (
    "id" UUID NOT NULL,
    "programme_id" UUID,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "scope" "LeaderboardScope" NOT NULL DEFAULT 'GLOBAL',
    "country_id" UUID,
    "contribution_types" "ContributionType"[],
    "threshold" INTEGER NOT NULL,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "achieved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contributor_spotlights" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "programme_id" UUID,
    "period" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "granted_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contributor_spotlights_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "civic_programmes_key_key" ON "civic_programmes"("key");

-- CreateIndex
CREATE UNIQUE INDEX "civic_programmes_completion_badge_id_key" ON "civic_programmes"("completion_badge_id");

-- CreateIndex
CREATE INDEX "civic_programmes_category_active_idx" ON "civic_programmes"("category", "active");

-- CreateIndex
CREATE INDEX "programme_localizations_programme_id_review_status_idx" ON "programme_localizations"("programme_id", "review_status");

-- CreateIndex
CREATE INDEX "programme_missions_programme_id_active_idx" ON "programme_missions"("programme_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "programme_missions_programme_id_key_key" ON "programme_missions"("programme_id", "key");

-- CreateIndex
CREATE INDEX "mission_completions_mission_id_idx" ON "mission_completions"("mission_id");

-- CreateIndex
CREATE UNIQUE INDEX "mission_completions_user_id_mission_id_key" ON "mission_completions"("user_id", "mission_id");

-- CreateIndex
CREATE UNIQUE INDEX "community_milestones_key_key" ON "community_milestones"("key");

-- CreateIndex
CREATE INDEX "contributor_spotlights_created_at_idx" ON "contributor_spotlights"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "contributor_spotlights_user_id_programme_id_period_key" ON "contributor_spotlights"("user_id", "programme_id", "period");

-- AddForeignKey
ALTER TABLE "civic_programmes" ADD CONSTRAINT "civic_programmes_completion_badge_id_fkey" FOREIGN KEY ("completion_badge_id") REFERENCES "badges"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programme_localizations" ADD CONSTRAINT "programme_localizations_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "civic_programmes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programme_localizations" ADD CONSTRAINT "programme_localizations_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programme_localizations" ADD CONSTRAINT "programme_localizations_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "programme_missions" ADD CONSTRAINT "programme_missions_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "civic_programmes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mission_completions" ADD CONSTRAINT "mission_completions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mission_completions" ADD CONSTRAINT "mission_completions_mission_id_fkey" FOREIGN KEY ("mission_id") REFERENCES "programme_missions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_milestones" ADD CONSTRAINT "community_milestones_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "civic_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_milestones" ADD CONSTRAINT "community_milestones_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributor_spotlights" ADD CONSTRAINT "contributor_spotlights_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributor_spotlights" ADD CONSTRAINT "contributor_spotlights_programme_id_fkey" FOREIGN KEY ("programme_id") REFERENCES "civic_programmes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributor_spotlights" ADD CONSTRAINT "contributor_spotlights_granted_by_id_fkey" FOREIGN KEY ("granted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Seeds: six configurable programmes, their completion badges (criteria
-- NULL → engine-issued only), missions with mandatory safety notes,
-- collective milestones, and culturally reviewed localizations with a
-- DRAFT sample proving the neutral fallback.

INSERT INTO "badges" ("id","key","name","description","category","artwork","issuing_authority","version") VALUES
(gen_random_uuid(),'prog-roots','Roots Keeper','Completed the Roots Collection programme.','CULTURAL_HERITAGE','{"active":"art/badges/prog-roots","historical":"art/badges/prog-roots-h","expired":"art/badges/prog-roots-e","revoked":"art/badges/prog-roots-r"}','platform',1),
(gen_random_uuid(),'prog-watchful','Watchful Eye','Completed the Watchful City programme.','COMMUNITY','{"active":"art/badges/prog-watchful","historical":"art/badges/prog-watchful-h","expired":"art/badges/prog-watchful-e","revoked":"art/badges/prog-watchful-r"}','platform',1),
(gen_random_uuid(),'prog-builders','Season Builder','Completed the Builders Season programme.','COMMUNITY','{"active":"art/badges/prog-builders","historical":"art/badges/prog-builders-h","expired":"art/badges/prog-builders-e","revoked":"art/badges/prog-builders-r"}','platform',1),
(gen_random_uuid(),'prog-keepers','Knowledge Keeper','Completed the Knowledge Keepers programme.','VALIDATION','{"active":"art/badges/prog-keepers","historical":"art/badges/prog-keepers-h","expired":"art/badges/prog-keepers-e","revoked":"art/badges/prog-keepers-r"}','platform',1),
(gen_random_uuid(),'prog-heritage','Heritage Scribe','Completed the Heritage Month programme.','CULTURAL_HERITAGE','{"active":"art/badges/prog-heritage","historical":"art/badges/prog-heritage-h","expired":"art/badges/prog-heritage-e","revoked":"art/badges/prog-heritage-r"}','platform',1),
(gen_random_uuid(),'prog-record','Voice of Record','Completed the People''s Record programme.','LEGACY','{"active":"art/badges/prog-record","historical":"art/badges/prog-record-h","expired":"art/badges/prog-record-e","revoked":"art/badges/prog-record-r"}','platform',1);

INSERT INTO "civic_programmes" ("id","key","category","name","description","completion_badge_id","sort_order") VALUES
(gen_random_uuid(),'roots-collection','ROOTS_COLLECTION','Roots Collection','Celebrate local identity — the places, names and stories that make your community yours.',(SELECT "id" FROM "badges" WHERE "key"='prog-roots'),1),
(gen_random_uuid(),'watchful-city','WATCHFUL_CITY','Watchful City','Responsible observation — public-space awareness that helps a community look after itself.',(SELECT "id" FROM "badges" WHERE "key"='prog-watchful'),2),
(gen_random_uuid(),'builders-season','BUILDERS_SEASON','Builders Season','A season of community improvement — document, flag and follow up on things worth fixing.',(SELECT "id" FROM "badges" WHERE "key"='prog-builders'),3),
(gen_random_uuid(),'knowledge-keepers','KNOWLEDGE_KEEPERS','Knowledge Keepers','Useful information and validation — help keep the community record accurate.',(SELECT "id" FROM "badges" WHERE "key"='prog-keepers'),4),
(gen_random_uuid(),'heritage-month','HERITAGE_MONTH','Heritage Month','Local cultural preservation — document traditions, landmarks and living heritage.',(SELECT "id" FROM "badges" WHERE "key"='prog-heritage'),5),
(gen_random_uuid(),'peoples-record','PEOPLES_RECORD','People''s Record','Historical contribution recognition — the community''s shared memory of what mattered.',(SELECT "id" FROM "badges" WHERE "key"='prog-record'),6);

INSERT INTO "programme_missions" ("id","programme_id","key","title","description","safety_note","requirements","sort_order") VALUES
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='roots-collection'),'roots-place','Tell us about a place that matters','Share a report about a locally significant place — a landmark, a market, a gathering spot.','Report only public places and public information. Never photograph or identify private residents.','{"contributionType":"REPORT_SUBMITTED","count":1}',1),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='roots-collection'),'roots-validate','Confirm a local account','Validate a community report about local life or history you can genuinely confirm.','Only confirm what you personally know or observe — never guess.','{"contributionType":"VALIDATION_CONFIRMED","count":1}',2),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='watchful-city'),'watchful-infra','Document a public infrastructure issue','Report a visible public-space issue — road damage, broken lighting, unsafe walkway.','Document only what is plainly visible from public space. Never enter restricted areas or approach hazards.','{"contributionType":"REPORT_SUBMITTED","count":1}',1),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='builders-season'),'builders-improve','Flag something worth fixing','Report a public amenity or infrastructure item the community could improve.','Stay in public space. Do not trespass, and never confront workers or residents.','{"contributionType":"REPORT_SUBMITTED","count":1}',1),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='knowledge-keepers'),'keepers-validate','Verify an existing community report','Review and validate a report you have direct knowledge of.','Confirm only what you can independently verify — accuracy matters more than volume.','{"contributionType":"VALIDATION_CONFIRMED","count":1}',1),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='knowledge-keepers'),'keepers-correct','Correct outdated local information','Submit an accepted correction to outdated public information.','Corrections must be factual and civil — describe the correction, never the person.','{"contributionType":"CORRECTION_ACCEPTED","count":1}',2),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),'heritage-document','Document a piece of living heritage','Share a report documenting a local tradition, landmark, craft or celebration.','Document respectfully and only with consent of people involved. Sacred or private ceremonies are off-limits.','{"contributionType":"COMMUNITY_CONTRIBUTION","count":1}',1),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='peoples-record'),'record-milestone','Add to the shared record','Make a useful contribution that becomes part of the community''s public record.','Contribute only what is yours to share and safe to publish.','{"contributionType":"REPORT_SUBMITTED","count":1}',1);

INSERT INTO "community_milestones" ("id","key","name","description","programme_id","scope","contribution_types","threshold") VALUES
(gen_random_uuid(),'hundred-reports','100 useful community reports','The community''s first hundred qualifying reports.',NULL,'GLOBAL',ARRAY['REPORT_SUBMITTED']::"ContributionType"[],100),
(gen_random_uuid(),'five-hundred-validations','500 confirmed validations','Half a thousand independent validations across the platform.',NULL,'GLOBAL',ARRAY['VALIDATION_CONFIRMED']::"ContributionType"[],500),
(gen_random_uuid(),'thousand-contributions','1,000 useful contributions','A thousand qualifying contributions of every kind.',NULL,'GLOBAL',ARRAY['REPORT_SUBMITTED','REPORT_VALIDATED','REPORT_CORROBORATED','REPORT_CONFIRMED_USEFUL','VALIDATION_CONFIRMED','CORRECTION_ACCEPTED','COMMUNITY_CONTRIBUTION','CIVIC_MISSION_COMPLETED','COMMUNITY_MILESTONE']::"ContributionType"[],1000),
(gen_random_uuid(),'heritage-archive-fifty','50 heritage documents','Fifty pieces of documented local life and heritage.',(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),'GLOBAL',ARRAY['COMMUNITY_CONTRIBUTION']::"ContributionType"[],50);

-- Culturally reviewed localizations (REVIEWED) + one DRAFT proving the
-- neutral fallback. Motifs reference craft/geography only — no sacred
-- symbols or traditional titles.
INSERT INTO "programme_localizations" ("id","programme_id","country_id","name","description","motif","palette","review_status","reviewed_at") VALUES
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='roots-collection'),(SELECT "id" FROM "countries" WHERE "iso2"='NG'),'Roots Collection — Nigeria','The places, names and stories that root your community — from the village square to the city market.','textile/adire','{"accent":"#2f6f4f"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='roots-collection'),(SELECT "id" FROM "countries" WHERE "iso2"='GH'),'Roots Collection — Ghana','Local identity and memory — hometown places and the stories around them.','textile/kente','{"accent":"#c77f1a"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='roots-collection'),(SELECT "id" FROM "countries" WHERE "iso2"='KE'),'Roots Collection — Kenya','The landscape and memory of home — places your neighbours know by heart.','landscape/highlands','{"accent":"#7a4a2b"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),(SELECT "id" FROM "countries" WHERE "iso2"='NG'),'Heritage Month — Nigeria','A month for documenting living heritage — crafts, celebrations, landmarks, oral memory.','textile/adire','{"accent":"#2f6f4f"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),(SELECT "id" FROM "countries" WHERE "iso2"='ET'),'Heritage Month — Ethiopia','A month for documenting living heritage — coffee traditions, weaving, highland landmarks.','textile/tibeb','{"accent":"#8a5a2b"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),(SELECT "id" FROM "countries" WHERE "iso2"='MA'),'Heritage Month — Morocco','A month for documenting living heritage — crafts, medina landmarks, celebrations.','pattern/zellige','{"accent":"#1f6f8b"}','REVIEWED',now()),
(gen_random_uuid(),(SELECT "id" FROM "civic_programmes" WHERE "key"='heritage-month'),(SELECT "id" FROM "countries" WHERE "iso2"='ZW'),'Heritage Month — Zimbabwe','A month for documenting living heritage — stone heritage sites, craft, community memory.','sculpture/stonework','{"accent":"#5f5aa2"}','DRAFT',NULL);
