-- Align rank_holdings.revoke_reason with snake_case convention
ALTER TABLE "rank_holdings" RENAME COLUMN "revokeReason" TO "revoke_reason";
