-- PROMPT 12 — notifications & real-time infrastructure.

-- New enum values (idempotent).
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'REPLY';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'REACTION';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'REPOST';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'VERIFICATION';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'LOCATION_ALERT';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'TOPIC_ALERT';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'INCIDENT_RESOLVED';
ALTER TYPE "NotificationKind" ADD VALUE IF NOT EXISTS 'EMERGENCY';

CREATE TYPE "NotificationFrequency" AS ENUM ('INSTANT', 'DIGEST', 'MUTED');
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED');

-- Per-follow alert preferences.
ALTER TABLE "geo_follows"
  ADD COLUMN "category_keys" TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN "frequency" "NotificationFrequency" NOT NULL DEFAULT 'INSTANT';

-- Topic subscriptions.
CREATE TABLE "category_follows" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "category_id" UUID NOT NULL,
  "subcategory_id" UUID,
  "frequency" "NotificationFrequency" NOT NULL DEFAULT 'INSTANT',
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "category_follows_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "category_follows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "category_follows_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "intel_categories"("id") ON DELETE CASCADE,
  CONSTRAINT "category_follows_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "intel_subcategories"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "category_follows_user_topic_follow_key" ON "category_follows"("user_id", "category_id", "subcategory_id") NULLS NOT DISTINCT;
CREATE INDEX "category_follows_category_id_idx" ON "category_follows"("category_id");

-- Notification dedupe key.
ALTER TABLE "notifications" ADD COLUMN "dedupe_key" TEXT;
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- Per-channel deliveries.
CREATE TABLE "notification_deliveries" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "notification_id" UUID NOT NULL,
  "channel" TEXT NOT NULL,
  "event_id" TEXT NOT NULL,
  "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
  "attempts" INT NOT NULL DEFAULT 0,
  "last_error" TEXT,
  "deliver_after" TIMESTAMPTZ,
  "acked_at" TIMESTAMPTZ,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "notification_deliveries_notification_id_channel_key" ON "notification_deliveries"("notification_id", "channel");
CREATE INDEX "notification_deliveries_status_deliver_after_idx" ON "notification_deliveries"("status", "deliver_after");

-- Outbox retry bookkeeping.
ALTER TABLE "outbox_events"
  ADD COLUMN "attempts" INT NOT NULL DEFAULT 0,
  ADD COLUMN "last_error" TEXT;
