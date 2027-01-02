-- CONNECT-05: caller-supplied idempotency keys on the agent activity ledger.
-- Unique per (connection, key) so replayed action requests dedupe to the
-- stored execution row instead of re-running. NULL keys are unrestricted.
ALTER TABLE "connect_activities" ADD COLUMN "idempotency_key" TEXT;
CREATE UNIQUE INDEX "connect_activities_connection_id_idempotency_key_key"
  ON "connect_activities"("connection_id", "idempotency_key");
