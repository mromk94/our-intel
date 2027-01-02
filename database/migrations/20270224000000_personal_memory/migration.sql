-- CONNECT-17 — Personal Intel Memory.
-- User-owned, agent-writable personal context: preferred routes,
-- saved/frequent places, favourite topics, channel + monitoring prefs,
-- freeform authorized notes. Precise-location entries are a separate
-- tier; every agent read/write lands in personal_memory_access.

CREATE TYPE "PersonalMemoryKind" AS ENUM (
  'ROUTE', 'LOCATION', 'AREA', 'TOPIC', 'CHANNEL', 'MONITORING', 'NOTE'
);

CREATE TABLE "personal_memories" (
  "id"                  UUID                     NOT NULL DEFAULT gen_random_uuid(),
  "user_id"             UUID                     NOT NULL,
  "kind"                "PersonalMemoryKind"     NOT NULL,
  -- the user's statement, verbatim or faithfully summarized
  "text"                VARCHAR(500)             NOT NULL,
  -- structured payload ({origin:{label,lat,lng},destination:{…}} etc.)
  "data"                JSONB                    NOT NULL DEFAULT '{}',
  -- carries precise coordinates — agent reads need memory:precise
  "precise"             BOOLEAN                  NOT NULL DEFAULT FALSE,
  -- soft link to a materialized entity (saved_route/geo_follow/…)
  "ref_type"            VARCHAR(40),
  "ref_id"              UUID,
  "authored_via"        "ReportProvenance"       NOT NULL DEFAULT 'HUMAN',
  "author_agent_id"     UUID,
  -- the verbatim instruction that created this entry
  "source_instruction"  VARCHAR(500),
  "created_at"          TIMESTAMPTZ              NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"          TIMESTAMPTZ              NOT NULL,
  "deleted_at"          TIMESTAMPTZ,
  CONSTRAINT "personal_memories_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "personal_memories_user_fk" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "personal_memories_agent_fk" FOREIGN KEY ("author_agent_id")
    REFERENCES "connect_agents"("id") ON DELETE SET NULL
);

CREATE INDEX "personal_memories_user_kind_idx" ON "personal_memories"("user_id", "kind");
CREATE INDEX "personal_memories_agent_idx"     ON "personal_memories"("author_agent_id");

-- Access log — every agent read/write/update/delete, auditable by the user.
CREATE TABLE "personal_memory_access" (
  "id"            UUID          NOT NULL DEFAULT gen_random_uuid(),
  "memory_id"     UUID,
  "user_id"       UUID          NOT NULL,
  "agent_id"      UUID,
  "connection_id" UUID,
  "action"        VARCHAR(16)   NOT NULL, -- READ | WRITE | UPDATE | DELETE
  "detail"        JSONB,
  "created_at"    TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "personal_memory_access_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "personal_memory_access_memory_fk" FOREIGN KEY ("memory_id")
    REFERENCES "personal_memories"("id") ON DELETE SET NULL,
  CONSTRAINT "personal_memory_access_user_fk" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "personal_memory_access_agent_fk" FOREIGN KEY ("agent_id")
    REFERENCES "connect_agents"("id") ON DELETE SET NULL,
  CONSTRAINT "personal_memory_access_conn_fk" FOREIGN KEY ("connection_id")
    REFERENCES "connect_connections"("id") ON DELETE SET NULL
);

CREATE INDEX "personal_memory_access_user_idx"   ON "personal_memory_access"("user_id", "created_at" DESC);
CREATE INDEX "personal_memory_access_memory_idx" ON "personal_memory_access"("memory_id");
