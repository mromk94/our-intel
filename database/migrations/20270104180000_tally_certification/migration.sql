-- PROMPT 10 — secure tallying + certification
-- Challenge grounds + evidence; official result reference + countersigner.

CREATE TYPE "ChallengeKind" AS ENUM (
  'CANDIDACY_DISQUALIFICATION',
  'VOTING_IRREGULARITY',
  'SUSPECTED_MANIPULATION',
  'ELIGIBILITY_DISPUTE',
  'TALLY_DISCREPANCY',
  'PROCEDURAL_VIOLATION'
);

ALTER TABLE "election_challenges"
  ADD COLUMN "kind" "ChallengeKind" NOT NULL DEFAULT 'TALLY_DISCREPANCY',
  ADD COLUMN "evidence" VARCHAR(4000);

ALTER TABLE "community_elections"
  ADD COLUMN "certified_reviewer_id" UUID,
  ADD COLUMN "result_ref" TEXT;

CREATE UNIQUE INDEX "community_elections_result_ref_key"
  ON "community_elections"("result_ref");
