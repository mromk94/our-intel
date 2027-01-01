-- Trust engine — versioned assessments + account label mirror (P04).

ALTER TABLE "reputation_accounts" ADD COLUMN     "trust_label" TEXT,
ADD COLUMN     "trust_provisional" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "user_restrictions" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "trust_assessments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "model_version" TEXT NOT NULL,
    "score" INTEGER,
    "label" TEXT NOT NULL,
    "provisional" BOOLEAN NOT NULL DEFAULT true,
    "leaderboard_eligible" BOOLEAN NOT NULL DEFAULT false,
    "factors" JSONB NOT NULL,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trust_assessments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trust_assessments_user_id_computed_at_idx" ON "trust_assessments"("user_id", "computed_at");

ALTER TABLE "trust_assessments" ADD CONSTRAINT "trust_assessments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
