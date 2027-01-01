-- PROMPT 11 — formal commissioning + succession
-- SUPERSEDED status (renewal/elected-successor replacement) and the
-- public appointment record references.

ALTER TYPE "CommissionStatus" ADD VALUE 'SUPERSEDED';

ALTER TABLE "sheriff_commissions"
  ADD COLUMN "commission_ref" TEXT,
  ADD COLUMN "certification_ref" TEXT;

CREATE UNIQUE INDEX "sheriff_commissions_commission_ref_key"
  ON "sheriff_commissions"("commission_ref");

-- Backfill refs for existing commissions.
UPDATE "sheriff_commissions"
SET "commission_ref" = 'OI-C-' || UPPER(LEFT(id::text, 8))
WHERE "commission_ref" IS NULL;
