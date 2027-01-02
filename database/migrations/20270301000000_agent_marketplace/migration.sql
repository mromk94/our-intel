-- CONNECT-19 — agent marketplace: developer-published listings, review
-- lifecycle, versions, ratings/reviews, install attribution.

CREATE TYPE "MarketplaceCategory" AS ENUM (
  'ROUTE_SCOUT','NEIGHBOURHOOD_WATCH','RESEARCH_AGENT',
  'COMMUNITY_REPORTER','INFRASTRUCTURE_WATCH','TRAVEL_INTELLIGENCE'
);
CREATE TYPE "MarketplaceListingStatus" AS ENUM (
  'DRAFT','IN_REVIEW','PUBLISHED','SUSPENDED','REJECTED'
);
CREATE TYPE "MarketplacePriceModel" AS ENUM ('FREE');

CREATE TABLE "agent_developer_profiles" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id"       UUID NOT NULL UNIQUE REFERENCES "users"("id") ON DELETE CASCADE,
  "display_name"  VARCHAR(80) NOT NULL,
  "bio"           VARCHAR(500),
  "website"       VARCHAR(300),
  "verified"      BOOLEAN NOT NULL DEFAULT false,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE "agent_listings" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "agent_id"      UUID NOT NULL UNIQUE REFERENCES "connect_agents"("id") ON DELETE CASCADE,
  "developer_id"  UUID NOT NULL REFERENCES "agent_developer_profiles"("id") ON DELETE CASCADE,
  "category"      "MarketplaceCategory" NOT NULL,
  "tagline"       VARCHAR(160) NOT NULL,
  "description"   TEXT NOT NULL,
  "icon"          VARCHAR(16),
  "capabilities"  TEXT[] NOT NULL DEFAULT '{}',
  "data_access"   TEXT[] NOT NULL DEFAULT '{}',
  "requested_scopes" TEXT[] NOT NULL DEFAULT '{}',
  "preset"        VARCHAR(40),
  "background_activity" VARCHAR(500),
  "external_deps" TEXT[] NOT NULL DEFAULT '{}',
  "version"       VARCHAR(20) NOT NULL,
  "changelog"     TEXT,
  "status"        "MarketplaceListingStatus" NOT NULL DEFAULT 'DRAFT',
  "review_note"   VARCHAR(500),
  "reviewed_at"   TIMESTAMPTZ,
  "reviewed_by_id" UUID REFERENCES "users"("id") ON DELETE SET NULL,
  "price_model"   "MarketplacePriceModel" NOT NULL DEFAULT 'FREE',
  "price_cents"   INTEGER,
  "revenue_share_bps" INTEGER,
  "install_count" INTEGER NOT NULL DEFAULT 0,
  "rating_avg"    DOUBLE PRECISION NOT NULL DEFAULT 0,
  "rating_count"  INTEGER NOT NULL DEFAULT 0,
  "published_at"  TIMESTAMPTZ,
  "suspended_at"  TIMESTAMPTZ,
  "suspend_reason" VARCHAR(500),
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX "agent_listings_status_idx" ON "agent_listings" ("status", "category");
CREATE INDEX "agent_listings_developer_idx" ON "agent_listings" ("developer_id");
CREATE INDEX "agent_listings_rating_idx" ON "agent_listings" ("rating_avg" DESC);
CREATE INDEX "agent_listings_installs_idx" ON "agent_listings" ("install_count" DESC);

CREATE TABLE "agent_listing_versions" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "listing_id"    UUID NOT NULL REFERENCES "agent_listings"("id") ON DELETE CASCADE,
  "version"       VARCHAR(20) NOT NULL,
  "changelog"     TEXT,
  "requested_scopes" TEXT[] NOT NULL DEFAULT '{}',
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("listing_id", "version")
);

CREATE TABLE "agent_listing_reviews" (
  "id"            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "listing_id"    UUID NOT NULL REFERENCES "agent_listings"("id") ON DELETE CASCADE,
  "user_id"       UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "rating"        SMALLINT NOT NULL,
  "body"          VARCHAR(2000),
  "developer_reply" VARCHAR(1000),
  "replied_at"    TIMESTAMPTZ,
  "created_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updated_at"    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("listing_id", "user_id"),
  CONSTRAINT "rating_1_5" CHECK ("rating" BETWEEN 1 AND 5)
);
CREATE INDEX "agent_listing_reviews_listing_idx" ON "agent_listing_reviews" ("listing_id", "created_at" DESC);

ALTER TABLE "connect_connections"
  ADD COLUMN "installed_listing_id" UUID REFERENCES "agent_listings"("id") ON DELETE SET NULL;
CREATE INDEX "connect_connections_listing_idx" ON "connect_connections" ("installed_listing_id") WHERE "installed_listing_id" IS NOT NULL;
