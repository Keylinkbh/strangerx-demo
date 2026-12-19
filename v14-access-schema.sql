-- Additive migration. Run as the database owner, not the application role.
CREATE TABLE IF NOT EXISTS moderation.adult_passes (
  reference text PRIMARY KEY, token_hash text UNIQUE NOT NULL,
  created_at bigint NOT NULL, expires_at bigint NOT NULL,
  device_hash text, revoked boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS moderation.moderator_accounts (
  username text PRIMARY KEY, token_hash text UNIQUE NOT NULL,
  created_at bigint NOT NULL, revoked boolean NOT NULL DEFAULT false
);
GRANT SELECT, INSERT, UPDATE, DELETE ON moderation.adult_passes TO moderation_app;
GRANT SELECT, INSERT, UPDATE ON moderation.moderator_accounts TO moderation_app;
