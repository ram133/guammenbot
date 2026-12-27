-- migrations/003_referral_upgrade.sql
-- Referral system upgrade: click tracking, anti-fraud flags, and lean composite indexes.
-- Safe to run on an existing GuammenBot D1 database (all statements are idempotent).
-- Run once:
--   npx wrangler d1 execute guammenbot-db --remote --file=migrations/003_referral_upgrade.sql
--   npx wrangler d1 execute guammenbot-db --remote --command "PRAGMA optimize;"

CREATE TABLE IF NOT EXISTS referral_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_code TEXT NOT NULL,
  referrer_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'link',
  ua_hash TEXT,
  clicked_at TEXT NOT NULL,
  FOREIGN KEY (referrer_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS fraud_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  related_user_id INTEGER,
  flag_type TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_referral_clicks_referrer_channel ON referral_clicks(referrer_id, channel);
CREATE INDEX IF NOT EXISTS idx_referral_events_referrer_created ON referral_events(referrer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created ON fraud_flags(status, created_at DESC);
