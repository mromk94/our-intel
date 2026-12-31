-- Intel Live (PROMPT 17) — live_broadcasts + live_messages + enums.
CREATE TYPE "BroadcastStatus" AS ENUM ('LIVE','ENDED','TERMINATED');
CREATE TYPE "GeoPrecision" AS ENUM ('HIDDEN','AREA','LOCALITY','EXACT');
CREATE TYPE "BroadcastAccess" AS ENUM ('PUBLIC','AUTHENTICATED','VERIFIED_ONLY');
CREATE TYPE "LiveMessageKind" AS ENUM ('CHAT','QUESTION','MODERATION');
ALTER TYPE "TargetType" ADD VALUE 'BROADCAST';

CREATE TABLE "live_broadcasts" (
  "id" uuid NOT NULL,
  "public_ref" text NOT NULL,
  "host_id" uuid NOT NULL,
  "title" text NOT NULL,
  "description" text,
  "status" "BroadcastStatus" NOT NULL DEFAULT 'LIVE',
  "country_id" uuid,
  "admin_area_id" uuid,
  "locality_id" uuid,
  "lat" double precision,
  "lng" double precision,
  "precision" "GeoPrecision" NOT NULL DEFAULT 'LOCALITY',
  "category_id" uuid,
  "linked_report_id" uuid,
  "access" "BroadcastAccess" NOT NULL DEFAULT 'PUBLIC',
  "anonymous_display" boolean NOT NULL DEFAULT false,
  "provider" text NOT NULL DEFAULT 'livekit',
  "room_name" text NOT NULL,
  "egress_id" text,
  "recording_enabled" boolean NOT NULL DEFAULT false,
  "allow_replay" boolean NOT NULL DEFAULT true,
  "replay_media_id" uuid,
  "replay_url" text,
  "viewer_count" integer NOT NULL DEFAULT 0,
  "peak_viewers" integer NOT NULL DEFAULT 0,
  "started_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ended_at" timestamptz,
  "terminated_by_id" uuid,
  "terminate_reason" text,
  "created_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_broadcasts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "live_broadcasts_public_ref_key" ON "live_broadcasts"("public_ref");
CREATE INDEX "live_broadcasts_status_created_at_idx" ON "live_broadcasts"("status","created_at");
CREATE INDEX "live_broadcasts_country_id_status_idx" ON "live_broadcasts"("country_id","status");
CREATE INDEX "live_broadcasts_host_id_idx" ON "live_broadcasts"("host_id");

CREATE TABLE "live_messages" (
  "id" uuid NOT NULL,
  "broadcast_id" uuid NOT NULL,
  "author_id" uuid,
  "kind" "LiveMessageKind" NOT NULL DEFAULT 'CHAT',
  "body" varchar(1000) NOT NULL,
  "hidden_at" timestamptz,
  "hidden_by_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "live_messages_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "live_messages_broadcast_id_created_at_idx" ON "live_messages"("broadcast_id","created_at");

ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_host_id_fkey" FOREIGN KEY ("host_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_terminated_by_id_fkey" FOREIGN KEY ("terminated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_admin_area_id_fkey" FOREIGN KEY ("admin_area_id") REFERENCES "administrative_areas"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_locality_id_fkey" FOREIGN KEY ("locality_id") REFERENCES "localities"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "intel_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_linked_report_id_fkey" FOREIGN KEY ("linked_report_id") REFERENCES "intel_reports"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_broadcasts" ADD CONSTRAINT "live_broadcasts_replay_media_id_fkey" FOREIGN KEY ("replay_media_id") REFERENCES "intel_media"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_messages" ADD CONSTRAINT "live_messages_broadcast_id_fkey" FOREIGN KEY ("broadcast_id") REFERENCES "live_broadcasts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "live_messages" ADD CONSTRAINT "live_messages_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "live_messages" ADD CONSTRAINT "live_messages_hidden_by_id_fkey" FOREIGN KEY ("hidden_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
