-- Index for action-scoped audit queries (governance audit slices + monitoring rollups).
CREATE INDEX "audit_logs_action_created_at_idx" ON "audit_logs"("action", "created_at");
