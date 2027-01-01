-- PROMPT 17 perf finding: window+status aggregation paths (campaign
-- scoring, leaderboard windows, milestone sweeps, integrity residue
-- scans) filter on status + created_at with no composite index —
-- Postgres seq-scans the table as it grows.
CREATE INDEX IF NOT EXISTS "civic_contributions_status_created_at_idx"
    ON "civic_contributions" ("status", "created_at");
