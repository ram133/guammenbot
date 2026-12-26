-- migrations/002_engagement_upgrade.sql
-- Upgrade an EXISTING GuammenBot D1 database (created from the original schema.sql).
-- Run once:
--   npx wrangler d1 execute guammenbot-db --remote --file=migrations/002_engagement_upgrade.sql
--
-- SQLite has no "ADD COLUMN IF NOT EXISTS", so re-running this file reports
-- "duplicate column name" errors. That is harmless: it means the column already exists.
-- Fresh installs should use schema.sql instead.

ALTER TABLE users ADD COLUMN longest_streak INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN referral_source TEXT;
ALTER TABLE users ADD COLUMN referral_rewarded INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN last_trivia_date TEXT;
ALTER TABLE users ADD COLUMN weekly_polls_count INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN weekly_challenge_week TEXT;
ALTER TABLE users ADD COLUMN weekly_challenge_claimed INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN badges TEXT DEFAULT '';

-- Keep each user's best streak at least as high as their current streak.
UPDATE users SET longest_streak = COALESCE(current_streak, 0)
  WHERE COALESCE(longest_streak, 0) < COALESCE(current_streak, 0);

-- Users already credited with the old referral bonus should not be paid again.
UPDATE users SET referral_rewarded = 1
  WHERE user_id IN (SELECT referred_id FROM referral_events WHERE referred_id IS NOT NULL);

CREATE TABLE IF NOT EXISTS active_polls (
  telegram_poll_id TEXT PRIMARY KEY,
  user_id INTEGER,
  poll_id TEXT,
  created_at TEXT
);

-- Indexes: lean and idempotent (safe to re-run). Composite indexes cover multi-column filters/sorts.
CREATE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by);
CREATE INDEX IF NOT EXISTS idx_users_points ON users(points DESC);
CREATE INDEX IF NOT EXISTS idx_users_village_points ON users(village, points DESC);
CREATE INDEX IF NOT EXISTS idx_users_weekly ON users(weekly_challenge_week, weekly_polls_count DESC);
CREATE INDEX IF NOT EXISTS idx_users_last_activity ON users(last_activity);
CREATE INDEX IF NOT EXISTS idx_redemptions_user_created ON redemptions(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_redemptions_status_created ON redemptions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_redemptions_code ON redemptions(code);
CREATE INDEX IF NOT EXISTS idx_poll_answers_poll_user ON poll_answers(poll_id, user_id);
CREATE INDEX IF NOT EXISTS idx_poll_answers_user_answered ON poll_answers(user_id, answered_at DESC);

-- After applying this migration, run once so SQLite refreshes planner stats:
--   npx wrangler d1 execute guammenbot-db --remote --command "PRAGMA optimize;"
