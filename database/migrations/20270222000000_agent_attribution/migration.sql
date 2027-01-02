-- CONNECT-15 — transparent AI attribution on every contribution surface.
-- Reports already carry authored_via + author_agent_id; this extends the
-- same two columns to comments, reactions, bookmarks and the revision
-- trail, and adds AGENT_SCHEDULED for automated routine output.

ALTER TYPE "ReportProvenance" ADD VALUE IF NOT EXISTS 'AGENT_SCHEDULED';

ALTER TABLE comments
  ADD COLUMN authored_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN author_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL;
CREATE INDEX comments_author_agent_id_idx ON comments(author_agent_id);

ALTER TABLE reactions
  ADD COLUMN authored_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN author_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL;
CREATE INDEX reactions_author_agent_id_idx ON reactions(author_agent_id);

ALTER TABLE bookmarks
  ADD COLUMN authored_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN author_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL;
CREATE INDEX bookmarks_author_agent_id_idx ON bookmarks(author_agent_id);

ALTER TABLE intel_revisions
  ADD COLUMN authored_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN author_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL;
CREATE INDEX intel_revisions_author_agent_id_idx ON intel_revisions(author_agent_id);
