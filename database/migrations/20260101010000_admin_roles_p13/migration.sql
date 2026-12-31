-- PROMPT 13 — admin roles, restrictions, appeals, privileged access, config
ALTER TYPE "UserRole" RENAME VALUE 'ADMIN' TO 'PLATFORM_ADMIN';
ALTER TYPE "UserRole" ADD VALUE 'ANALYST';
ALTER TYPE "UserRole" ADD VALUE 'SUPPORT_AGENT';
ALTER TYPE "UserRole" ADD VALUE 'VERIFICATION_REVIEWER';
ALTER TYPE "UserRole" ADD VALUE 'GEO_ADMIN';
ALTER TYPE "UserRole" ADD VALUE 'TRUST_SAFETY_LEAD';
ALTER TYPE "UserRole" ADD VALUE 'SUPER_ADMIN';

ALTER TYPE "ModerationActionKind" ADD VALUE 'ESCALATION';
ALTER TYPE "ModerationActionKind" ADD VALUE 'VISIBILITY_RESTRICTION';
ALTER TYPE "ModerationActionKind" ADD VALUE 'ACCOUNT_RESTRICTION';
ALTER TYPE "ModerationActionKind" ADD VALUE 'REINSTATEMENT';

CREATE TYPE "RestrictionKind" AS ENUM ('POST_INTEL','COMMENT','REACT','MESSAGE','ALL_WRITE');
CREATE TYPE "AppealStatus" AS ENUM ('OPEN','APPROVED','REJECTED');
CREATE TYPE "SensitivityTag" AS ENUM ('ELECTIONS','CRIME_VICTIM','PII','RESTRICTED_EVIDENCE');
CREATE TYPE "PrivilegedResource" AS ENUM ('ANONYMOUS_AUTHOR','EXACT_COORDINATES','RESTRICTED_EVIDENCE','USER_IDENTITY');

ALTER TABLE "intel_reports" ADD COLUMN "sensitive_tags" "SensitivityTag"[] NOT NULL DEFAULT '{}';

CREATE TABLE "user_restrictions" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "kind" "RestrictionKind" NOT NULL,
  "reason" text,
  "created_by_id" uuid,
  "expires_at" timestamptz,
  "lifted_at" timestamptz,
  "lifted_by_id" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "user_restrictions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_restrictions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "user_restrictions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL,
  CONSTRAINT "user_restrictions_lifted_by_id_fkey" FOREIGN KEY ("lifted_by_id") REFERENCES "users"("id") ON DELETE SET NULL
);
CREATE INDEX "user_restrictions_user_id_kind_lifted_at_idx" ON "user_restrictions"("user_id","kind","lifted_at");

CREATE TABLE "appeals" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL,
  "action_id" uuid,
  "body" text NOT NULL,
  "status" "AppealStatus" NOT NULL DEFAULT 'OPEN',
  "decision_by_id" uuid,
  "decision_note" text,
  "decided_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "appeals_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "appeals_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
  CONSTRAINT "appeals_action_id_fkey" FOREIGN KEY ("action_id") REFERENCES "moderation_actions"("id") ON DELETE SET NULL,
  CONSTRAINT "appeals_decision_by_id_fkey" FOREIGN KEY ("decision_by_id") REFERENCES "users"("id") ON DELETE SET NULL
);
CREATE INDEX "appeals_status_created_at_idx" ON "appeals"("status","created_at");

CREATE TABLE "privileged_access_logs" (
  "id" uuid NOT NULL DEFAULT gen_random_uuid(),
  "actor_id" uuid NOT NULL,
  "resource" "PrivilegedResource" NOT NULL,
  "resource_id" uuid NOT NULL,
  "justification" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "privileged_access_logs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "privileged_access_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE
);
CREATE INDEX "privileged_access_logs_actor_id_created_at_idx" ON "privileged_access_logs"("actor_id","created_at");
CREATE INDEX "privileged_access_logs_resource_resource_id_idx" ON "privileged_access_logs"("resource","resource_id");

CREATE TABLE "platform_config" (
  "key" text NOT NULL,
  "value" jsonb NOT NULL,
  "updated_by_id" uuid,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "platform_config_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "platform_config_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL
);
