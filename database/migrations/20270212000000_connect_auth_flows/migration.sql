-- CreateEnum
CREATE TYPE "ConnectDeviceCodeStatus" AS ENUM ('PENDING', 'APPROVED', 'DENIED', 'EXPIRED');

-- AlterTable
ALTER TABLE "connect_agents" ADD COLUMN     "client_secret_hash" CHAR(64),
ADD COLUMN     "redirectUris" TEXT[];

-- CreateTable
CREATE TABLE "connect_auth_codes" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "connection_id" UUID,
    "code_hash" CHAR(64) NOT NULL,
    "scopes" TEXT[],
    "redirect_uri" TEXT NOT NULL,
    "code_challenge" TEXT NOT NULL,
    "code_challenge_method" TEXT NOT NULL DEFAULT 'S256',
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connect_auth_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "connect_device_codes" (
    "id" UUID NOT NULL,
    "agent_id" UUID NOT NULL,
    "device_code_hash" CHAR(64) NOT NULL,
    "user_code" TEXT NOT NULL,
    "scopes" TEXT[],
    "status" "ConnectDeviceCodeStatus" NOT NULL DEFAULT 'PENDING',
    "user_id" UUID,
    "connection_id" UUID,
    "poll_interval_sec" INTEGER NOT NULL DEFAULT 5,
    "last_polled_at" TIMESTAMPTZ,
    "poll_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "connect_device_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "connect_auth_codes_code_hash_key" ON "connect_auth_codes"("code_hash");

-- CreateIndex
CREATE INDEX "connect_auth_codes_user_id_created_at_idx" ON "connect_auth_codes"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "connect_device_codes_device_code_hash_key" ON "connect_device_codes"("device_code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "connect_device_codes_user_code_key" ON "connect_device_codes"("user_code");

-- CreateIndex
CREATE INDEX "connect_device_codes_agent_id_created_at_idx" ON "connect_device_codes"("agent_id", "created_at");

-- CreateIndex
CREATE INDEX "connect_device_codes_status_expires_at_idx" ON "connect_device_codes"("status", "expires_at");

-- AddForeignKey
ALTER TABLE "connect_auth_codes" ADD CONSTRAINT "connect_auth_codes_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_auth_codes" ADD CONSTRAINT "connect_auth_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_auth_codes" ADD CONSTRAINT "connect_auth_codes_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_device_codes" ADD CONSTRAINT "connect_device_codes_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "connect_agents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_device_codes" ADD CONSTRAINT "connect_device_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "connect_device_codes" ADD CONSTRAINT "connect_device_codes_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "connect_connections"("id") ON DELETE SET NULL ON UPDATE CASCADE;

