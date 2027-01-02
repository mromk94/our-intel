-- Trigram indexes for geography free-text search.
-- geography/search runs ILIKE '%q%' + similarity() over four tables
-- (~160k rows combined). pg_trgm is already installed; these GIN
-- indexes turn the seq scans into index-assisted lookups.
CREATE INDEX IF NOT EXISTS idx_countries_name_trgm
  ON countries USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_admin_areas_name_trgm
  ON administrative_areas USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_localities_name_trgm
  ON localities USING gin (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_landmarks_name_trgm
  ON landmarks USING gin (name gin_trgm_ops);
