-- Rebuild geo_follows dedupe index with NULLS NOT DISTINCT — polymorphic
-- targets leave three of four FKs NULL; standard unique treats NULLs as
-- distinct and would allow duplicate subscriptions.

DROP INDEX "geo_follows_user_id_target_type_country_id_admin_area_id_locality_id_landmark_id_key";
CREATE UNIQUE INDEX "geo_follows_user_id_target_type_country_id_admin_area_id_locality_id_landmark_id_key"
    ON "geo_follows"("user_id", "target_type", "country_id", "admin_area_id", "locality_id", "landmark_id")
    NULLS NOT DISTINCT;
