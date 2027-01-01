-- Incident room subscriptions (Prompt 16) — per-incident follows with the
-- same INSTANT/DIGEST/MUTED delivery preference as geo + topic follows.
CREATE TABLE "incident_follows" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "incident_id" UUID NOT NULL,
    "frequency" "NotificationFrequency" NOT NULL DEFAULT 'INSTANT',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incident_follows_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "incident_follows_user_id_incident_id_key" ON "incident_follows"("user_id", "incident_id");
CREATE INDEX "incident_follows_incident_id_idx" ON "incident_follows"("incident_id");

ALTER TABLE "incident_follows" ADD CONSTRAINT "incident_follows_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incident_follows" ADD CONSTRAINT "incident_follows_incident_id_fkey"
    FOREIGN KEY ("incident_id") REFERENCES "incidents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
