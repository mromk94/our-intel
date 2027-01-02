-- CONNECT-18 — multi-agent collaboration.
-- A coordinator agent delegates bounded sub-tasks to other agents the
-- SAME user has authorized. Every participant acts through its own
-- connection + scopes — delegation transfers work, never permission.

CREATE TYPE "ConnectCollabStatus" AS ENUM (
  'OPEN', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED'
);
CREATE TYPE "CollabParticipantRole" AS ENUM ('COORDINATOR', 'WORKER');
CREATE TYPE "CollabTaskStatus" AS ENUM (
  'PENDING', 'ACCEPTED', 'DECLINED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED'
);
CREATE TYPE "CollabMessageKind" AS ENUM (
  'BROADCAST', 'TASK_UPDATE', 'RESULT', 'QUERY', 'SUMMARY'
);

CREATE TABLE "connect_collaborations" (
  "id"             UUID                    NOT NULL DEFAULT gen_random_uuid(),
  "user_id"        UUID                    NOT NULL,
  "coordinator_connection_id" UUID         NOT NULL,
  "coordinator_agent_id"       UUID        NOT NULL,
  "objective"      VARCHAR(500)            NOT NULL,
  "context"        JSONB                   NOT NULL DEFAULT '{}',
  "status"         "ConnectCollabStatus"   NOT NULL DEFAULT 'OPEN',
  "summary"        JSONB,
  "max_tasks"      INT                     NOT NULL DEFAULT 20,
  "max_depth"      INT                     NOT NULL DEFAULT 3,
  "created_at"     TIMESTAMPTZ             NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"     TIMESTAMPTZ             NOT NULL,
  "completed_at"   TIMESTAMPTZ,
  CONSTRAINT "connect_collaborations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connect_collaborations_user_fk" FOREIGN KEY ("user_id")
    REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collaborations_conn_fk" FOREIGN KEY ("coordinator_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collaborations_agent_fk" FOREIGN KEY ("coordinator_agent_id")
    REFERENCES "connect_agents"("id") ON DELETE CASCADE
);
CREATE INDEX "connect_collaborations_user_idx" ON "connect_collaborations"("user_id", "status");

CREATE TABLE "connect_collab_participants" (
  "id"            UUID                   NOT NULL DEFAULT gen_random_uuid(),
  "collab_id"     UUID                   NOT NULL,
  "agent_id"      UUID                   NOT NULL,
  "connection_id" UUID                   NOT NULL,
  "role"          "CollabParticipantRole" NOT NULL DEFAULT 'WORKER',
  "added_by_connection_id" UUID,
  "created_at"    TIMESTAMPTZ            NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "connect_collab_participants_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connect_collab_participants_collab_fk" FOREIGN KEY ("collab_id")
    REFERENCES "connect_collaborations"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_participants_agent_fk" FOREIGN KEY ("agent_id")
    REFERENCES "connect_agents"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_participants_conn_fk" FOREIGN KEY ("connection_id")
    REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_participants_addedby_fk" FOREIGN KEY ("added_by_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE SET NULL,
  CONSTRAINT "connect_collab_participants_collab_conn_uq" UNIQUE ("collab_id", "connection_id")
);
CREATE INDEX "connect_collab_participants_conn_idx" ON "connect_collab_participants"("connection_id");

CREATE TABLE "connect_collab_tasks" (
  "id"              UUID               NOT NULL DEFAULT gen_random_uuid(),
  "collab_id"       UUID               NOT NULL,
  "parent_task_id"  UUID,
  "from_connection_id" UUID            NOT NULL,
  "to_connection_id"   UUID            NOT NULL,
  "to_agent_id"        UUID            NOT NULL,
  "title"           VARCHAR(200)       NOT NULL,
  "input"           JSONB              NOT NULL DEFAULT '{}',
  "status"          "CollabTaskStatus" NOT NULL DEFAULT 'PENDING',
  "result"          JSONB,
  "error"           VARCHAR(500),
  "depth"           INT                NOT NULL DEFAULT 0,
  "chain_agent_ids" UUID[]             NOT NULL DEFAULT '{}',
  "created_at"      TIMESTAMPTZ        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at"      TIMESTAMPTZ        NOT NULL,
  "completed_at"    TIMESTAMPTZ,
  CONSTRAINT "connect_collab_tasks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connect_collab_tasks_collab_fk" FOREIGN KEY ("collab_id")
    REFERENCES "connect_collaborations"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_tasks_parent_fk" FOREIGN KEY ("parent_task_id")
    REFERENCES "connect_collab_tasks"("id") ON DELETE SET NULL,
  CONSTRAINT "connect_collab_tasks_from_conn_fk" FOREIGN KEY ("from_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_tasks_to_conn_fk" FOREIGN KEY ("to_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_tasks_to_agent_fk" FOREIGN KEY ("to_agent_id")
    REFERENCES "connect_agents"("id") ON DELETE CASCADE
);
CREATE INDEX "connect_collab_tasks_collab_idx"   ON "connect_collab_tasks"("collab_id", "status");
CREATE INDEX "connect_collab_tasks_to_conn_idx"  ON "connect_collab_tasks"("to_connection_id", "status");

CREATE TABLE "connect_collab_messages" (
  "id"                UUID                NOT NULL DEFAULT gen_random_uuid(),
  "collab_id"         UUID                NOT NULL,
  "task_id"           UUID,
  "from_connection_id" UUID               NOT NULL,
  "to_connection_id"   UUID,
  "kind"              "CollabMessageKind" NOT NULL DEFAULT 'BROADCAST',
  "body"              VARCHAR(2000)       NOT NULL,
  "created_at"        TIMESTAMPTZ         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "connect_collab_messages_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connect_collab_messages_collab_fk" FOREIGN KEY ("collab_id")
    REFERENCES "connect_collaborations"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_messages_task_fk" FOREIGN KEY ("task_id")
    REFERENCES "connect_collab_tasks"("id") ON DELETE SET NULL,
  CONSTRAINT "connect_collab_messages_from_fk" FOREIGN KEY ("from_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_messages_to_fk" FOREIGN KEY ("to_connection_id")
    REFERENCES "connect_connections"("id") ON DELETE SET NULL
);
CREATE INDEX "connect_collab_messages_collab_idx" ON "connect_collab_messages"("collab_id", "created_at");

CREATE TABLE "connect_collab_events" (
  "id"         UUID          NOT NULL DEFAULT gen_random_uuid(),
  "collab_id"  UUID          NOT NULL,
  "agent_id"   UUID,
  "task_id"    UUID,
  "action"     VARCHAR(48)   NOT NULL,
  "metadata"   JSONB,
  "created_at" TIMESTAMPTZ   NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "connect_collab_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "connect_collab_events_collab_fk" FOREIGN KEY ("collab_id")
    REFERENCES "connect_collaborations"("id") ON DELETE CASCADE,
  CONSTRAINT "connect_collab_events_agent_fk" FOREIGN KEY ("agent_id")
    REFERENCES "connect_agents"("id") ON DELETE SET NULL,
  CONSTRAINT "connect_collab_events_task_fk" FOREIGN KEY ("task_id")
    REFERENCES "connect_collab_tasks"("id") ON DELETE SET NULL
);
CREATE INDEX "connect_collab_events_collab_idx" ON "connect_collab_events"("collab_id", "created_at" DESC);
