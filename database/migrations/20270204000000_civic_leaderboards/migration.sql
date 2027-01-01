-- CreateEnum
CREATE TYPE "LeaderboardScope" AS ENUM ('GLOBAL', 'COUNTRY', 'ADMIN_AREA', 'LOCALITY');

-- CreateEnum
CREATE TYPE "LeaderboardCategory" AS ENUM ('OVERALL', 'MOST_VALIDATED', 'TOP_VALIDATORS', 'COMMUNITY_IMPACT', 'RISING', 'MONTHLY_CHAMPIONS', 'ALL_TIME');

-- CreateEnum
CREATE TYPE "LeaderboardPeriod" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'ANNUAL', 'ALL_TIME');


-- AlterTable
ALTER TABLE "reputation_accounts" ADD COLUMN     "leaderboard_identity" TEXT NOT NULL DEFAULT 'HANDLE',
ADD COLUMN     "leaderboard_opt_out" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "leaderboard_entries" (
    "id" UUID NOT NULL,
    "category" "LeaderboardCategory" NOT NULL,
    "period" "LeaderboardPeriod" NOT NULL,
    "window_start" TIMESTAMPTZ NOT NULL,
    "window_end" TIMESTAMPTZ NOT NULL,
    "scope" "LeaderboardScope" NOT NULL,
    "scope_id" UUID,
    "user_id" UUID NOT NULL,
    "score" DOUBLE PRECISION NOT NULL,
    "rank" INTEGER NOT NULL,
    "period_points" INTEGER NOT NULL,
    "qualifying_count" INTEGER NOT NULL,
    "algorithm" TEXT NOT NULL DEFAULT 'v1',
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leaderboard_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leaderboard_runs" (
    "id" UUID NOT NULL,
    "category" "LeaderboardCategory" NOT NULL,
    "period" "LeaderboardPeriod" NOT NULL,
    "window_start" TIMESTAMPTZ NOT NULL,
    "window_end" TIMESTAMPTZ NOT NULL,
    "scope" "LeaderboardScope" NOT NULL,
    "scope_id" UUID,
    "algorithm" TEXT NOT NULL DEFAULT 'v1',
    "entries_written" INTEGER NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leaderboard_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leaderboard_entries_category_period_window_start_scope_scop_idx" ON "leaderboard_entries"("category", "period", "window_start", "scope", "scope_id", "rank");

-- CreateIndex
CREATE INDEX "leaderboard_entries_user_id_category_period_idx" ON "leaderboard_entries"("user_id", "category", "period");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_entries_category_period_window_start_scope_scop_key" ON "leaderboard_entries"("category", "period", "window_start", "scope", "scope_id", "user_id");

-- CreateIndex
CREATE INDEX "leaderboard_runs_category_period_scope_computed_at_idx" ON "leaderboard_runs"("category", "period", "scope", "computed_at");

-- AddForeignKey
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
