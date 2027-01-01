-- Graduated appeal outcomes (PROMPT 15): the appeal lifecycle gains the
-- five review outcomes; APPROVED maps to OVERTURNED, REJECTED to UPHELD.

ALTER TYPE "AppealStatus" RENAME TO "AppealStatus_old";

CREATE TYPE "AppealStatus" AS ENUM (
  'OPEN', 'UPHELD', 'OVERTURNED', 'MODIFIED', 'RETURNED_FOR_REVIEW', 'ESCALATED'
);

ALTER TABLE "appeals" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "appeals" ALTER COLUMN "status" TYPE "AppealStatus" USING (
  CASE "status"::text
    WHEN 'APPROVED' THEN 'OVERTURNED'
    WHEN 'REJECTED' THEN 'UPHELD'
    ELSE 'OPEN'
  END
)::"AppealStatus";
ALTER TABLE "appeals" ALTER COLUMN "status" SET DEFAULT 'OPEN';
DROP TYPE "AppealStatus_old";

-- Public transparency reference for every appeal.
ALTER TABLE "appeals" ADD COLUMN "appeal_ref" TEXT;
UPDATE "appeals"
SET "appeal_ref" = 'OI-A-' || UPPER(SUBSTRING(REPLACE("id"::text, '-', ''), 1, 8));
ALTER TABLE "appeals" ALTER COLUMN "appeal_ref" SET NOT NULL;
CREATE UNIQUE INDEX "appeals_appeal_ref_key" ON "appeals"("appeal_ref");
