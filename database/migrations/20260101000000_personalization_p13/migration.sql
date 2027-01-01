-- Interface/feed/media/shortcut personalization (Prompt 13) — merged-patch
-- JSON document, same shape as `notifications`/`privacy`.
ALTER TABLE "user_preferences" ADD COLUMN "personalization" JSONB NOT NULL DEFAULT '{}';
