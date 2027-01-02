-- CONNECT-14 — provider compatibility + onboarding.
-- The registry user owns OAuth clients created by RFC 7591 dynamic
-- client registration (external providers like ChatGPT/Claude register
-- themselves — there is no human developer row to attribute them to).
INSERT INTO "users" ("id", "email", "handle", "password_hash", "role", "status", "created_at", "updated_at")
VALUES (
  'a1d7b0b4-5f4d-4f0a-9c8e-2e6d8f0a1b2c',
  'connect-registry@our-intel.internal',
  'connect-registry',
  '!disabled!',
  'USER',
  'ACTIVE',
  now(), now()
)
ON CONFLICT ("handle") DO NOTHING;
