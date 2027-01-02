-- CONNECT hardening — hot-path indexes found missing in the production
-- audit. The outbox relay polls `processed_at IS NULL` every second;
-- without a partial index that scan walks the full (ever-growing) table.
CREATE INDEX IF NOT EXISTS outbox_events_pending_idx
  ON outbox_events (occurred_at)
  WHERE processed_at IS NULL;

-- Geospatial sweeps (route corridors, nearby-report lookups) run
-- ST_DWithin over geography columns — needs a GiST index or every
-- call seq-scans intel_reports.
CREATE INDEX IF NOT EXISTS intel_reports_public_location_gist
  ON intel_reports USING GIST (public_location);
