-- Prompt 09 — polymorphic geographic subscriptions (country/area/locality/landmark).

CREATE TABLE "geo_follows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "target_type" "GeoTargetType" NOT NULL,
    "country_id" UUID,
    "admin_area_id" UUID,
    "locality_id" UUID,
    "landmark_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "geo_follows_pkey" PRIMARY KEY ("id")
);

-- NULLS NOT DISTINCT: unused polymorphic FKs are NULL; without this clause
-- Postgres treats NULLs as distinct and duplicate follows slip through.
CREATE UNIQUE INDEX "geo_follows_user_id_target_type_country_id_admin_area_id_locality_id_landmark_id_key"
    ON "geo_follows"("user_id", "target_type", "country_id", "admin_area_id", "locality_id", "landmark_id")
    NULLS NOT DISTINCT;
CREATE INDEX "geo_follows_user_id_idx" ON "geo_follows"("user_id");

ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_country_id_fkey"
    FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_admin_area_id_fkey"
    FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_locality_id_fkey"
    FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_landmark_id_fkey"
    FOREIGN KEY ("landmark_id") REFERENCES "landmarks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
