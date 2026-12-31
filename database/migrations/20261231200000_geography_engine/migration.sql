-- Prompt 05 — Global geography engine.
-- External source IDs (GeoNames), ISO 3166-2 codes, timezone/population
-- enrichment, alias source flags, and trigram indexes for fuzzy search.

-- Trigram extension for name/alias fuzzy search.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- AlterTable
ALTER TABLE "administrative_areas" ADD COLUMN     "geoname_id" INTEGER,
ADD COLUMN     "iso_code" TEXT,
ADD COLUMN     "population" INTEGER;

-- AlterTable
ALTER TABLE "countries" ADD COLUMN     "capital" TEXT,
ADD COLUMN     "continent" CHAR(2),
ADD COLUMN     "geoname_id" INTEGER,
ADD COLUMN     "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "population" INTEGER;

-- AlterTable
ALTER TABLE "geographic_aliases" ADD COLUMN     "external_id" INTEGER,
ADD COLUMN     "is_historic" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "is_preferred" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "landmarks" ADD COLUMN     "feature_code" TEXT,
ADD COLUMN     "geoname_id" INTEGER;

-- AlterTable
ALTER TABLE "localities" ADD COLUMN     "feature_code" TEXT,
ADD COLUMN     "geoname_id" INTEGER,
ADD COLUMN     "population" INTEGER,
ADD COLUMN     "timezone" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "administrative_areas_geoname_id_key" ON "administrative_areas"("geoname_id");

-- CreateIndex
CREATE UNIQUE INDEX "countries_geoname_id_key" ON "countries"("geoname_id");

-- CreateIndex
CREATE UNIQUE INDEX "geographic_aliases_external_id_key" ON "geographic_aliases"("external_id");

-- CreateIndex
CREATE UNIQUE INDEX "landmarks_geoname_id_key" ON "landmarks"("geoname_id");

-- CreateIndex
CREATE UNIQUE INDEX "localities_geoname_id_key" ON "localities"("geoname_id");

-- Trigram indexes — power ILIKE/similarity search on names + aliases.
CREATE INDEX "countries_name_trgm" ON "countries" USING gin ("name" gin_trgm_ops);
CREATE INDEX "administrative_areas_name_trgm" ON "administrative_areas" USING gin ("name" gin_trgm_ops);
CREATE INDEX "localities_name_trgm" ON "localities" USING gin ("name" gin_trgm_ops);
CREATE INDEX "landmarks_name_trgm" ON "landmarks" USING gin ("name" gin_trgm_ops);
CREATE INDEX "geographic_aliases_alias_trgm" ON "geographic_aliases" USING gin ("alias" gin_trgm_ops);
