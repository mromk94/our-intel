-- Secure ballot redesign (PROMPT 09): participation records (WHO voted)
-- are separated from anonymous ballot contents (WHAT was chosen). The
-- voter→choice link is destroyed at the schema level — ballots carry a
-- one-time receipt hash instead of a voter reference.

-- 1. Participation registry — the one-person-one-ballot invariant.
CREATE TABLE "election_participations" (
  "id"          UUID NOT NULL DEFAULT gen_random_uuid(),
  "election_id" UUID NOT NULL,
  "voter_id"    UUID NOT NULL,
  "created_at"  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "election_participations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "election_participations_election_id_voter_id_key"
  ON "election_participations"("election_id", "voter_id");
CREATE INDEX "election_participations_voter_id_idx"
  ON "election_participations"("voter_id");
ALTER TABLE "election_participations"
  ADD CONSTRAINT "election_participations_election_id_fkey"
  FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "election_participations"
  ADD CONSTRAINT "election_participations_voter_id_fkey"
  FOREIGN KEY ("voter_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 2. Backfill participation from existing ballots BEFORE destroying the link.
INSERT INTO "election_participations" ("election_id", "voter_id", "created_at")
  SELECT "election_id", "voter_id", "created_at" FROM "election_ballots"
  ON CONFLICT ("election_id", "voter_id") DO NOTHING;

-- 3. Anonymize ballots: drop the voter edge, add the receipt nullifier.
ALTER TABLE "election_ballots" DROP CONSTRAINT "election_ballots_voter_id_fkey";
DROP INDEX "election_ballots_election_id_voter_id_key";
ALTER TABLE "election_ballots" DROP COLUMN "voter_id";
ALTER TABLE "election_ballots" ADD COLUMN "receipt_hash" TEXT;
UPDATE "election_ballots" SET "receipt_hash" = md5(random()::text || "id"::text)
  WHERE "receipt_hash" IS NULL;
ALTER TABLE "election_ballots" ALTER COLUMN "receipt_hash" SET NOT NULL;
CREATE UNIQUE INDEX "election_ballots_receipt_hash_key" ON "election_ballots"("receipt_hash");
