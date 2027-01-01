-- PROMPT 13 — civic reputation integrity & anti-farming engine.
-- Signals (ReputationFlag) stay advisory; this migration adds the
-- confirmed-violation layer, versioned risk assessments, and delayed
-- reward confirmation holds.

CREATE TYPE "IntegrityLevel" AS ENUM ('CLEAR', 'REVIEW', 'WATCH', 'RESTRICTED');
CREATE TYPE "IntegrityViolationState" AS ENUM ('CONFIRMED', 'APPEALED', 'UPHELD', 'OVERTURNED');
CREATE TYPE "RewardHoldStatus" AS ENUM ('HELD', 'RELEASED', 'DENIED');

-- New detector signal classes.
ALTER TYPE "ReputationFlagType" ADD VALUE 'REPEATED_RELATIONSHIP';
ALTER TYPE "ReputationFlagType" ADD VALUE 'REVERSAL_PATTERN';
ALTER TYPE "ReputationFlagType" ADD VALUE 'CAMPAIGN_ABUSE';
ALTER TYPE "ReputationFlagType" ADD VALUE 'LOW_QUALITY_PATTERN';
ALTER TYPE "ReputationFlagType" ADD VALUE 'ADMIN_MANIPULATION';

-- Deferred-award gate on the projection.
ALTER TABLE "reputation_accounts" ADD COLUMN "integrity_hold" BOOLEAN NOT NULL DEFAULT false;

-- Integrity appeals link to the violation they challenge.
ALTER TABLE "appeals" ADD COLUMN "integrity_violation_id" UUID;
CREATE UNIQUE INDEX "appeals_integrity_violation_id_key" ON "appeals"("integrity_violation_id");

CREATE TABLE "integrity_assessments" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "model_version" TEXT NOT NULL,
    "risk_score" INTEGER NOT NULL,
    "level" "IntegrityLevel" NOT NULL,
    "provisional" BOOLEAN NOT NULL DEFAULT true,
    "factors" JSONB NOT NULL,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_assessments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "integrity_violations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "ReputationFlagType" NOT NULL,
    "severity" TEXT NOT NULL DEFAULT 'MEDIUM',
    "evidence" JSONB NOT NULL,
    "contribution_ids" JSONB NOT NULL,
    "points_reversed" INTEGER NOT NULL DEFAULT 0,
    "state" "IntegrityViolationState" NOT NULL DEFAULT 'CONFIRMED',
    "note" TEXT,
    "confirmed_by_id" UUID NOT NULL,
    "confirmed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "integrity_violations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "reward_holds" (
    "id" UUID NOT NULL,
    "contribution_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RewardHoldStatus" NOT NULL DEFAULT 'HELD',
    "release_at" TIMESTAMPTZ,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reward_holds_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "integrity_assessments_user_id_computed_at_idx" ON "integrity_assessments"("user_id", "computed_at");
CREATE INDEX "integrity_violations_user_id_state_idx" ON "integrity_violations"("user_id", "state");
CREATE INDEX "integrity_violations_kind_state_idx" ON "integrity_violations"("kind", "state");
CREATE UNIQUE INDEX "reward_holds_contribution_id_key" ON "reward_holds"("contribution_id");
CREATE INDEX "reward_holds_status_release_at_idx" ON "reward_holds"("status", "release_at");

ALTER TABLE "appeals" ADD CONSTRAINT "appeals_integrity_violation_id_fkey" FOREIGN KEY ("integrity_violation_id") REFERENCES "integrity_violations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "integrity_assessments" ADD CONSTRAINT "integrity_assessments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "integrity_violations" ADD CONSTRAINT "integrity_violations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "integrity_violations" ADD CONSTRAINT "integrity_violations_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "reward_holds" ADD CONSTRAINT "reward_holds_contribution_id_fkey" FOREIGN KEY ("contribution_id") REFERENCES "civic_contributions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reward_holds" ADD CONSTRAINT "reward_holds_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reward_holds" ADD CONSTRAINT "reward_holds_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed the configurable integrity scoring rule (thresholds/weights are
-- operational config, not code).
INSERT INTO "reputation_rules" ("key", "value", "updated_at")
VALUES (
  'integrity:scoring',
  '{
    "weights": {
      "RATE_SPIKE": 15, "RECIPROCAL_VALIDATION": 25, "DUPLICATE_SUBMISSION": 20,
      "SOURCE_CAP_TRIP": 10, "REPEATED_RELATIONSHIP": 25, "REVERSAL_PATTERN": 20,
      "CAMPAIGN_ABUSE": 20, "LOW_QUALITY_PATTERN": 10, "ADMIN_MANIPULATION": 30,
      "OTHER": 10
    },
    "signalCountCap": 3,
    "levels": { "REVIEW": 25, "WATCH": 50, "RESTRICTED": 80 },
    "holdAt": "WATCH",
    "holdReleaseDays": 7,
    "provisionalBelowSignals": 2,
    "detectors": {
      "duplicate": { "minIdentical": 3, "windowDays": 7 },
      "relationship": { "minPairValidations": 4, "windowDays": 30 },
      "reversal": { "minReversals": 3, "minRatio": 0.4 },
      "campaign": { "minBurstEvents": 8, "requireMultiplier": true },
      "lowQuality": { "minZeroAward": 5, "windowDays": 7 },
      "adminPattern": { "minCorrections": 3 }
    }
  }'::jsonb,
  CURRENT_TIMESTAMP
) ON CONFLICT ("key") DO NOTHING;
