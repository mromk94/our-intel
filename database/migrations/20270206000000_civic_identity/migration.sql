-- AlterTable
ALTER TABLE "civic_ranks" ADD COLUMN     "benefits" JSONB;

-- AlterTable
ALTER TABLE "reputation_accounts" ADD COLUMN     "hidden_badge_keys" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "selected_frame" TEXT,
ADD COLUMN     "show_badges" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_board_positions" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_distinctions" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_points" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "show_stats" BOOLEAN NOT NULL DEFAULT true;

-- Rank recognition benefits — display-only flags; they can never grant
-- moderation, credibility, election or confidential-access privileges.
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/witness", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true}'::jsonb WHERE "key" = 'witness';
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/observer", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true, "profileFrame": "frames/bronze"}'::jsonb WHERE "key" = 'observer';
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/pathfinder", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true, "profileFrame": "frames/silver", "featuredEligible": true}'::jsonb WHERE "key" = 'pathfinder';
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/vanguard", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true, "profileFrame": "frames/gold", "featuredEligible": true, "spotlightEligible": true}'::jsonb WHERE "key" = 'vanguard';
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/luminary", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true, "profileFrame": "frames/platinum", "featuredEligible": true, "spotlightEligible": true}'::jsonb WHERE "key" = 'luminary';
UPDATE "civic_ranks" SET "benefits" = '{"rankEmblem": "emblems/legacy", "achievementShowcase": true, "publicPortfolio": true, "historicalArchive": true, "profileFrame": "frames/heritage", "featuredEligible": true, "spotlightEligible": true}'::jsonb WHERE "key" = 'legacy';
