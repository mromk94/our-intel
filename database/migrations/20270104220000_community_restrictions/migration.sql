-- Graduated sheriff enforcement (PROMPT 14): jurisdiction-scoped
-- restrictions. A sheriff's Level-4 tool binds to their commission's
-- node — it blocks a user's writes only inside that community, never
-- platform-wide (that stays UserRestriction, staff-tier).

CREATE TABLE "community_restrictions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "commission_id" UUID NOT NULL,
    "case_id" UUID,
    "level" "JurisdictionLevel" NOT NULL,
    "country_id" UUID NOT NULL,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "kind" "RestrictionKind" NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
    "expires_at" TIMESTAMPTZ NOT NULL,
    "reason" TEXT,
    "revoked_at" TIMESTAMPTZ,
    "revoked_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT "community_restrictions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "community_restrictions_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
    CONSTRAINT "community_restrictions_commission_id_fkey"
        FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id"),
    CONSTRAINT "community_restrictions_case_id_fkey"
        FOREIGN KEY ("case_id") REFERENCES "moderation_cases"("id") ON DELETE SET NULL,
    CONSTRAINT "community_restrictions_revoked_by_id_fkey"
        FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX "community_restrictions_user_scope_idx"
    ON "community_restrictions" ("user_id", "revoked_at", "expires_at");
CREATE INDEX "community_restrictions_country_idx"
    ON "community_restrictions" ("country_id");
