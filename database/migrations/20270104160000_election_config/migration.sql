-- Election configuration surface (PROMPT 07): election design fields,
-- publication step, eligibility overrides, challenge window.

CREATE TYPE "ElectionVotingMethod" AS ENUM ('PLURALITY', 'APPROVAL');
CREATE TYPE "ElectionTieBreak" AS ENUM ('EARLIEST_CANDIDACY', 'OLDEST_ACCOUNT');

ALTER TABLE "community_elections"
  ADD COLUMN "name" TEXT,
  ADD COLUMN "description" TEXT,
  ADD COLUMN "voting_method" "ElectionVotingMethod" NOT NULL DEFAULT 'PLURALITY',
  ADD COLUMN "min_participation" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "tie_break" "ElectionTieBreak" NOT NULL DEFAULT 'EARLIEST_CANDIDACY',
  ADD COLUMN "term_days" INTEGER,
  ADD COLUMN "challenge_window_hours" INTEGER NOT NULL DEFAULT 48,
  ADD COLUMN "challenges_close_at" TIMESTAMPTZ,
  ADD COLUMN "voter_rules" JSONB,
  ADD COLUMN "candidate_rules" JSONB,
  ADD COLUMN "published_at" TIMESTAMPTZ,
  ADD COLUMN "published_by_id" UUID;

ALTER TABLE "community_elections" ADD CONSTRAINT "community_elections_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
