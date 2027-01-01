-- Sheriff Command dashboard (PROMPT 12): community announcements issued
-- by commissioned sheriffs, always labelled as community-Sheriff notices.

CREATE TABLE "community_announcements" (
    "id"            UUID         NOT NULL,
    "commission_id" UUID         NOT NULL,
    "author_id"     UUID         NOT NULL,
    "level"         "JurisdictionLevel" NOT NULL,
    "country_id"    UUID         NOT NULL,
    "admin_area_id" UUID,
    "locality_id"   UUID,
    "body"          VARCHAR(2000) NOT NULL,
    "expires_at"    TIMESTAMPTZ,
    "created_at"    TIMESTAMPTZ  NOT NULL DEFAULT now(),

    CONSTRAINT "community_announcements_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "community_announcements_node_idx"
    ON "community_announcements"("country_id", "admin_area_id", "locality_id", "created_at");

ALTER TABLE "community_announcements"
    ADD CONSTRAINT "community_announcements_commission_id_fkey"
    FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "community_announcements"
    ADD CONSTRAINT "community_announcements_author_id_fkey"
    FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
