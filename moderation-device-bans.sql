-- Run first on synthetic-data staging, then as the database owner in production.
-- A browser is represented only by its existing server-HMAC device fingerprint.
CREATE TABLE IF NOT EXISTS moderation.device_bans (
  device_hash text PRIMARY KEY CHECK (device_hash ~ '^[a-f0-9]{64}$'),
  expires_at bigint NOT NULL CHECK (expires_at > 0)
);
CREATE INDEX IF NOT EXISTS device_bans_expiry ON moderation.device_bans (expires_at);
GRANT SELECT, INSERT, UPDATE, DELETE ON moderation.device_bans TO moderation_app;
