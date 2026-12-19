-- V1.2 moderation migration. Run as the dedicated database owner, on a test branch first.
-- Runtime role must have only USAGE on moderation and DML on this table.
CREATE SCHEMA IF NOT EXISTS moderation;
CREATE TABLE IF NOT EXISTS moderation.reports (
  id text PRIMARY KEY CHECK (id ~ '^[a-f0-9]{20}$'),
  created bigint NOT NULL CHECK (created > 0),
  priority smallint NOT NULL CHECK (priority BETWEEN 0 AND 2),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolve','dismiss','ban-session','ban-device-24h')),
  reviewed bigint,
  payload text NOT NULL CHECK (length(payload) BETWEEN 50 AND 100000),
  CHECK ((status = 'open' AND reviewed IS NULL) OR (status <> 'open' AND reviewed IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS reports_expiry ON moderation.reports (created);
CREATE INDEX IF NOT EXISTS reports_priority ON moderation.reports (priority, created DESC);
