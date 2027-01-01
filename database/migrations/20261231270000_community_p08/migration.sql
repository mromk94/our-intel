-- PROMPT 08 — community missions + watch collections on geo follows

-- AlterTable
ALTER TABLE "geo_follows" ADD COLUMN "collection_id" UUID;

-- CreateTable
CREATE TABLE "community_missions" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "category_id" UUID,
    "country_id" UUID,
    "admin_area_id" UUID,
    "goal" INTEGER NOT NULL DEFAULT 10,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_missions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "community_missions_ends_at_idx" ON "community_missions"("ends_at");

-- CreateIndex
CREATE INDEX "geo_follows_collection_id_idx" ON "geo_follows"("collection_id");

-- AddForeignKey
ALTER TABLE "geo_follows" ADD CONSTRAINT "geo_follows_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_missions" ADD CONSTRAINT "community_missions_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "intel_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_missions" ADD CONSTRAINT "community_missions_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_missions" ADD CONSTRAINT "community_missions_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
