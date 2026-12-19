-- Additive V1.5 migration, apply as existing moderation owner.
CREATE TABLE IF NOT EXISTS moderation.publication (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  banner bytea,
  music bytea
);
GRANT SELECT, INSERT, UPDATE ON moderation.publication TO moderation_app;
