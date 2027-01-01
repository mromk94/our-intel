-- CreateEnum
CREATE TYPE "ConnectAgentStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "ConnectAgentType" AS ENUM ('ASSISTANT', 'AUTOMATION', 'INTEGRATION');

-- CreateEnum
CREATE TYPE "ConnectConnectionStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ConnectCredentialType" AS ENUM ('ACCESS_TOKEN', 'REFRESH_TOKEN', 'DEVICE_CODE');

-- CreateEnum
CREATE TYPE "ConnectPermissionLevel" AS ENUM ('READ', 'WRITE', 'EXECUTE');

-- CreateEnum
CREATE TYPE "ConnectApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ConnectTaskStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ConnectActivityStatus" AS ENUM ('SUCCEEDED', 'DENIED', 'FAILED');

-- DropForeignKey
ALTER TABLE "appeals" DROP CONSTRAINT "appeals_action_id_fkey";

-- DropForeignKey
ALTER TABLE "appeals" DROP CONSTRAINT "appeals_decision_by_id_fkey";

-- DropForeignKey
ALTER TABLE "appeals" DROP CONSTRAINT "appeals_user_id_fkey";

-- DropForeignKey
ALTER TABLE "category_follows" DROP CONSTRAINT "category_follows_category_id_fkey";

-- DropForeignKey
ALTER TABLE "category_follows" DROP CONSTRAINT "category_follows_subcategory_id_fkey";

-- DropForeignKey
ALTER TABLE "category_follows" DROP CONSTRAINT "category_follows_user_id_fkey";

-- DropForeignKey
ALTER TABLE "community_restrictions" DROP CONSTRAINT "community_restrictions_case_id_fkey";

-- DropForeignKey
ALTER TABLE "community_restrictions" DROP CONSTRAINT "community_restrictions_commission_id_fkey";

-- DropForeignKey
ALTER TABLE "community_restrictions" DROP CONSTRAINT "community_restrictions_revoked_by_id_fkey";

-- DropForeignKey
ALTER TABLE "community_restrictions" DROP CONSTRAINT "community_restrictions_user_id_fkey";

-- DropForeignKey
ALTER TABLE "evidence_reviews" DROP CONSTRAINT "evidence_reviews_evidence_id_fkey";

-- DropForeignKey
ALTER TABLE "evidence_reviews" DROP CONSTRAINT "evidence_reviews_reviewer_id_fkey";

-- DropForeignKey
ALTER TABLE "intel_reports" DROP CONSTRAINT "intel_reports_country_id_fkey";

-- DropForeignKey
ALTER TABLE "intel_views" DROP CONSTRAINT "intel_views_report_id_fkey";

-- DropForeignKey
ALTER TABLE "intel_views" DROP CONSTRAINT "intel_views_viewer_id_fkey";

-- DropForeignKey
ALTER TABLE "notification_deliveries" DROP CONSTRAINT "notification_deliveries_notification_id_fkey";

-- DropForeignKey
ALTER TABLE "platform_config" DROP CONSTRAINT "platform_config_updated_by_id_fkey";

-- DropForeignKey
ALTER TABLE "privileged_access_logs" DROP CONSTRAINT "privileged_access_logs_actor_id_fkey";

-- DropForeignKey
ALTER TABLE "user_restrictions" DROP CONSTRAINT "user_restrictions_created_by_id_fkey";

-- DropForeignKey
ALTER TABLE "user_restrictions" DROP CONSTRAINT "user_restrictions_lifted_by_id_fkey";

-- DropForeignKey
ALTER TABLE "user_restrictions" DROP CONSTRAINT "user_restrictions_user_id_fkey";

-- DropIndex
DROP INDEX "administrative_areas_boundary_gist";

-- DropIndex
DROP INDEX "administrative_areas_center_gist";

-- DropIndex
DROP INDEX "administrative_areas_name_trgm";

-- DropIndex
DROP INDEX "countries_boundary_gist";

-- DropIndex
DROP INDEX "countries_name_trgm";

-- DropIndex
DROP INDEX "geographic_aliases_alias_trgm";

-- DropIndex
DROP INDEX "geographic_boundaries_boundary_gist";

-- DropIndex
DROP INDEX "incident_locations_location_gist";

-- DropIndex
DROP INDEX "intel_reports_public_location_gist";

-- DropIndex
DROP INDEX "intel_reports_restricted_location_gist";

-- DropIndex
DROP INDEX "landmarks_location_gist";

-- DropIndex
DROP INDEX "landmarks_name_trgm";

-- DropIndex
DROP INDEX "localities_location_gist";

-- DropIndex
DROP INDEX "localities_name_trgm";

-- AlterTable
ALTER TABLE "appeals" ALTER COLUMN "id" DROP DEFAULT;

-- AlterTable
ALTER TABLE "category_follows" ALTER COLUMN "id" DROP DEFAULT;

-- CreateTable
CREATE TABLE "connect_agents" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'custom',
    "agent_type" "ConnectAgentType" NOT NULL DEFAULT 'ASSISTANT',
    "client_id" TEXT NOT NULL,
    "developer_id" UUID NOT NULL,
    "status" "ConnectAgentStatus" NOT NULL DEFAULT 'ACTIVE',
    "status_reason" TEXT,
    "status_by_id" UUID,
    "suspended_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "connect_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_connections" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "status" "ConnectConnectionStatus" NOT NULL DEFAULT 'PENDING',
    "permission_profile" TEXT NOT NULL DEFAULT 'standard',
    "authorized_scopes" TEXT[],
    "connected_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "last_activity_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "connect_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_credentials" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "credential_hash" CHAR(64) NOT NULL,
    "credential_type" "ConnectCredentialType" NOT NULL,
    "replaced_by_id" UUID,
    "last_used_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connect_credentials_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_permissions" (
    "id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "permission_key" TEXT NOT NULL,
    "permission_level" "ConnectPermissionLevel" NOT NULL DEFAULT 'READ',
    "approval_required" BOOLEAN NOT NULL DEFAULT false,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "connect_permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_activities" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "connection_id" UUID,
    "action" TEXT NOT NULL,
    "resource_type" TEXT,
    "resource_id" UUID,
    "execution_status" "ConnectActivityStatus" NOT NULL,
    "metadata" JSONB,
    "ip" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connect_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_tasks" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "connection_id" UUID,
    "task_type" TEXT NOT NULL,
    "task_payload" JSONB NOT NULL,
    "status" "ConnectTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "scheduled_at" TIMESTAMPTZ NOT NULL,
    "run_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "connect_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_approvals" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "connection_id" UUID,
    "requested_action" TEXT NOT NULL,
    "action_payload" JSONB NOT NULL,
    "reason" TEXT,
    "status" "ConnectApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "approved_at" TIMESTAMPTZ,
    "rejected_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connect_approvals_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "connect_agents_client_id_key" ON "connect_agents"("client_id");

-- CreateIndex
CREATE INDEX "connect_agents_developer_id_idx" ON "connect_agents"("developer_id");

-- CreateIndex
CREATE INDEX "connect_agents_status_idx" ON "connect_agents"("status");

-- CreateIndex
CREATE INDEX "connect_connections_agent_id_idx" ON "connect_connections"("agent_id");

-- CreateIndex
CREATE INDEX "connect_connections_status_idx" ON "connect_connections"("status");

-- CreateIndex
CREATE UNIQUE INDEX "connect_connections_user_id_agent_id_key" ON "connect_connections"("user_id", "agent_id");

-- CreateIndex
CREATE UNIQUE INDEX "connect_credentials_credential_hash_key" ON "connect_credentials"("credential_hash");

-- CreateIndex
CREATE INDEX "connect_credentials_connection_id_idx" ON "connect_credentials"("connection_id");

-- CreateIndex
CREATE INDEX "connect_credentials_expires_at_idx" ON "connect_credentials"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "connect_permissions_connection_id_permission_key_key" ON "connect_permissions"("connection_id", "permission_key");

-- CreateIndex
CREATE INDEX "connect_activities_user_id_created_at_idx" ON "connect_activities"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "connect_activities_agent_id_created_at_idx" ON "connect_activities"("agent_id", "created_at");

-- CreateIndex
CREATE INDEX "connect_activities_connection_id_created_at_idx" ON "connect_activities"("connection_id", "created_at");

-- CreateIndex
CREATE INDEX "connect_tasks_status_scheduled_at_idx" ON "connect_tasks"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "connect_tasks_user_id_created_at_idx" ON "connect_tasks"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "connect_approvals_user_id_status_idx" ON "connect_approvals"("user_id", "status");

-- CreateIndex
CREATE INDEX "connect_approvals_agent_id_status_idx" ON "connect_approvals"("agent_id", "status");

-- CreateIndex
CREATE INDEX "connect_approvals_status_expires_at_idx" ON "connect_approvals"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "user_restrictions" ADD CONSTRAINT "user_restrictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_restrictions" ADD CONSTRAINT "user_restrictions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_restrictions" ADD CONSTRAINT "user_restrictions_lifted_by_id_fkey" FOREIGN KEY ("lifted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_decision_by_id_fkey" FOREIGN KEY ("decision_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "appeals" ADD CONSTRAINT "appeals_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "moderation_actions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "privileged_access_logs" ADD CONSTRAINT "privileged_access_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_config" ADD CONSTRAINT "platform_config_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_follows" ADD CONSTRAINT "category_follows_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_follows" ADD CONSTRAINT "category_follows_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "intel_categories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category_follows" ADD CONSTRAINT "category_follows_subcategory_id_fkey" FOREIGN KEY ("subcategory_id") REFERENCES "intel_subcategories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_reports" ADD CONSTRAINT "intel_reports_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_views" ADD CONSTRAINT "intel_views_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "intel_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "intel_views" ADD CONSTRAINT "intel_views_viewer_id_fkey" FOREIGN KEY ("viewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_reviews" ADD CONSTRAINT "evidence_reviews_evidence_id_fkey" FOREIGN KEY ("evidence_id") REFERENCES "intel_evidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence_reviews" ADD CONSTRAINT "evidence_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_restrictions" ADD CONSTRAINT "community_restrictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_restrictions" ADD CONSTRAINT "community_restrictions_commission_id_fkey" FOREIGN KEY ("commission_id") REFERENCES "sheriff_commissions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_restrictions" ADD CONSTRAINT "community_restrictions_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "moderation_cases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "community_restrictions" ADD CONSTRAINT "community_restrictions_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_agents" ADD CONSTRAINT "connect_agents_developer_id_fkey" FOREIGN KEY ("developer_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_agents" ADD CONSTRAINT "connect_agents_status_by_id_fkey" FOREIGN KEY ("status_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_connections" ADD CONSTRAINT "connect_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_connections" ADD CONSTRAINT "connect_connections_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_credentials" ADD CONSTRAINT "connect_credentials_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_permissions" ADD CONSTRAINT "connect_permissions_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_activities" ADD CONSTRAINT "connect_activities_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_activities" ADD CONSTRAINT "connect_activities_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_activities" ADD CONSTRAINT "connect_activities_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_tasks" ADD CONSTRAINT "connect_tasks_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_tasks" ADD CONSTRAINT "connect_tasks_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_tasks" ADD CONSTRAINT "connect_tasks_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_approvals" ADD CONSTRAINT "connect_approvals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_approvals" ADD CONSTRAINT "connect_approvals_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_approvals" ADD CONSTRAINT "connect_approvals_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_approvals" ADD CONSTRAINT "connect_approvals_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- RenameIndex
ALTER INDEX "category_follows_user_topic_follow_key" RENAME TO "category_follows_user_id_category_id_subcategory_id_key";

-- RenameIndex
ALTER INDEX "community_announcements_node_idx" RENAME TO "community_announcements_country_id_admin_area_id_locality_i_idx";

-- RenameIndex
ALTER INDEX "community_restrictions_country_idx" RENAME TO "community_restrictions_country_id_idx";

-- RenameIndex
ALTER INDEX "community_restrictions_user_scope_idx" RENAME TO "community_restrictions_user_id_revoked_at_expires_at_idx";

-- RenameIndex
ALTER INDEX "geo_follows_user_id_target_type_country_id_admin_area_id_locali" RENAME TO "geo_follows_user_id_target_type_country_id_admin_area_id_lo_key";

