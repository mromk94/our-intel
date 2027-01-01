-- Commission tenure (PROMPT 06): suspension/resignation records,
-- caretaker designation + mandatory election follow-up, and the
-- DB-level guard against conflicting active commissions.

-- AlterTable
ALTER TABLE "sheriff_commissions"
  ADD COLUMN "caretaker_justification" TEXT,
  ADD COLUMN "follow_up_election_id" UUID,
  ADD COLUMN "is_caretaker" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "resign_reason" TEXT,
  ADD COLUMN "resigned_at" TIMESTAMPTZ,
  ADD COLUMN "suspend_reason" TEXT,
  ADD COLUMN "suspended_at" TIMESTAMPTZ,
  ADD COLUMN "suspended_by_id" UUID;

-- AddForeignKey
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_suspended_by_id_fkey" FOREIGN KEY ("suspended_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sheriff_commissions" ADD CONSTRAINT "sheriff_commissions_follow_up_election_id_fkey" FOREIGN KEY ("follow_up_election_id") REFERENCES "community_elections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One ACTIVE commission per user — a sheriff serves one jurisdiction at a
-- time; "conflicting commissions" cannot exist at the row level.
CREATE UNIQUE INDEX "sheriff_commissions_one_active_per_user" ON "sheriff_commissions"("user_id") WHERE "status" = 'ACTIVE';
