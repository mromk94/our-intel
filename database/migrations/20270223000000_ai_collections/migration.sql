-- CONNECT-16 — AI-generated intelligence collections.
-- Collections gain provenance (CONNECT-15 convention), membership for
-- shared/collaborative access, an auto-refresh spec for continuously
-- updated sets, and an activity trail.

ALTER TABLE collections
  ADD COLUMN authored_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN author_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL,
  ADD COLUMN refresh_spec jsonb,
  ADD COLUMN refresh_interval_min int,
  ADD COLUMN next_refresh_at timestamptz,
  ADD COLUMN last_refresh_at timestamptz;
CREATE INDEX collections_author_agent_id_idx ON collections(author_agent_id);
CREATE INDEX collections_next_refresh_idx ON collections(next_refresh_at)
  WHERE next_refresh_at IS NOT NULL AND deleted_at IS NULL;

ALTER TABLE collection_items
  ADD COLUMN added_via "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  ADD COLUMN added_by_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL,
  ADD COLUMN added_by_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE TYPE "CollectionMemberRole" AS ENUM ('VIEWER', 'EDITOR');

CREATE TABLE collection_members (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id   uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            "CollectionMemberRole" NOT NULL DEFAULT 'VIEWER',
  invited_by_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  added_via       "ReportProvenance" NOT NULL DEFAULT 'HUMAN',
  added_by_agent_id uuid REFERENCES connect_agents(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (collection_id, user_id)
);
CREATE INDEX collection_members_user_idx ON collection_members(user_id);

CREATE TABLE collection_events (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id uuid NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  actor_id      uuid REFERENCES users(id) ON DELETE SET NULL,
  agent_id      uuid REFERENCES connect_agents(id) ON DELETE SET NULL,
  action        varchar(48) NOT NULL,
  metadata      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collection_events_collection_idx ON collection_events(collection_id, created_at DESC);
