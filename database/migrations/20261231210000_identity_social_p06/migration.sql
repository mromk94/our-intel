-- CreateEnum
CREATE TYPE "VerificationTokenKind" AS ENUM ('EMAIL_VERIFY', 'PHONE_VERIFY', 'PASSWORD_RESET');

-- CreateEnum
CREATE TYPE "ResidencyLevel" AS ENUM ('UNDECLARED', 'TOURIST', 'RESIDENT', 'CITIZEN');

-- CreateEnum
CREATE TYPE "ReputationEventKind" AS ENUM ('ORIGINAL_REPORT', 'EVIDENCE_CONTRIBUTION', 'CORROBORATED_REPORT', 'VERIFIED_CONTRIBUTION', 'CORRECTION', 'MODERATION_ACTION');















-- AlterTable
ALTER TABLE "user_profiles" ADD COLUMN     "country_id" UUID,
ADD COLUMN     "residency_level" "ResidencyLevel" NOT NULL DEFAULT 'UNDECLARED',
ADD COLUMN     "residency_verified" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "user_sessions" ADD COLUMN     "device_id" UUID,
ADD COLUMN     "device_label" TEXT,
ADD COLUMN     "last_used_at" TIMESTAMPTZ,
ADD COLUMN     "replaced_by_id" UUID;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "email_verified_at" TIMESTAMPTZ,
ADD COLUMN     "failed_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "locked_until" TIMESTAMPTZ,
ADD COLUMN     "phone_verified_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "verification_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "VerificationTokenKind" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verification_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reputation_events" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" "ReputationEventKind" NOT NULL,
    "subject_type" TEXT NOT NULL,
    "subject_id" UUID,
    "weight" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reputation_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "country_access_policies" (
    "id" UUID NOT NULL,
    "country_id" UUID NOT NULL,
    "required_residency" "ResidencyLevel" NOT NULL DEFAULT 'TOURIST',
    "nationals_exempt" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "set_by_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "country_access_policies_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "verification_tokens_token_hash_key" ON "verification_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "verification_tokens_user_id_kind_idx" ON "verification_tokens"("user_id", "kind");

-- CreateIndex
CREATE INDEX "reputation_events_user_id_kind_idx" ON "reputation_events"("user_id", "kind");

-- CreateIndex
CREATE INDEX "reputation_events_subject_type_subject_id_idx" ON "reputation_events"("subject_type", "subject_id");

-- CreateIndex
CREATE UNIQUE INDEX "country_access_policies_country_id_key" ON "country_access_policies"("country_id");

-- AddForeignKey
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_sessions" ADD CONSTRAINT "user_sessions_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "user_devices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "verification_tokens" ADD CONSTRAINT "verification_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reputation_events" ADD CONSTRAINT "reputation_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "country_access_policies" ADD CONSTRAINT "country_access_policies_country_id_fkey" FOREIGN KEY ("country_id") REFERENCES "countries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "country_access_policies" ADD CONSTRAINT "country_access_policies_set_by_id_fkey" FOREIGN KEY ("set_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

