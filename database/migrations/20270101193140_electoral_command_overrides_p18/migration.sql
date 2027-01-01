-- AlterEnum
ALTER TYPE "ElectionStatus" ADD VALUE 'OVERRIDDEN';

CREATE TABLE "election_overrides" (
    "id" UUID NOT NULL,
    "override_ref" TEXT NOT NULL,
    "election_id" UUID NOT NULL,
    "admin_id" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "reason" VARCHAR(2000) NOT NULL,
    "policy_ref" VARCHAR(200) NOT NULL,
    "previous_state" JSONB NOT NULL,
    "new_state" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "election_overrides_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "election_overrides_override_ref_key" ON "election_overrides"("override_ref");

-- CreateIndex
CREATE INDEX "election_overrides_election_id_idx" ON "election_overrides"("election_id");

-- CreateIndex
CREATE INDEX "election_overrides_admin_id_created_at_idx" ON "election_overrides"("admin_id", "created_at");

ALTER TABLE "election_overrides" ADD CONSTRAINT "election_overrides_election_id_fkey" FOREIGN KEY ("election_id") REFERENCES "community_elections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "election_overrides" ADD CONSTRAINT "election_overrides_admin_id_fkey" FOREIGN KEY ("admin_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

