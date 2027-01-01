-- Sheriff moderation case sources (PROMPT 13): how a case entered the
-- queue — community report, staff referral, sheriff observation,
-- community dispute, or automated detection.

CREATE TYPE "ModerationCaseSource" AS ENUM ('REPORT', 'REFERRAL', 'OBSERVATION', 'DISPUTE', 'AUTOMATION');

ALTER TABLE "moderation_cases"
    ADD COLUMN "source" "ModerationCaseSource" NOT NULL DEFAULT 'REPORT';
