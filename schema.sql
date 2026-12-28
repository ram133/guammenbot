-- schema.sql for Cloudflare D1 (fresh installs)
-- GuammenBot engagement upgrade: streaks + freezes, trivia, referrals with source tracking,
-- weekly challenges, badges, real poll_answer tracking, admin tools.
-- Existing database? Apply migrations/002_engagement_upgrade.sql instead (do not re-run this file's ALTERs).

CREATE TABLE IF NOT EXISTS users (
  user_id INTEGER PRIMARY KEY,
  username TEXT,
  first_name TEXT,
  points INTEGER DEFAULT 0,
  polls_completed INTEGER DEFAULT 0,
  trust_score INTEGER DEFAULT 20,
  join_date TEXT,
  age_range TEXT,
  village TEXT,
  gender TEXT,
  language TEXT DEFAULT 'en',
  onboarding_complete INTEGER DEFAULT 0,
  current_step TEXT DEFAULT 'start',
  last_activity TEXT,
  last_poll_time TEXT,
  daily_points INTEGER DEFAULT 0,
  daily_points_date TEXT,
  current_streak INTEGER DEFAULT 0,
  longest_streak INTEGER DEFAULT 0,
  last_streak_date TEXT,
  streak_freezes INTEGER DEFAULT 1,
  flags TEXT DEFAULT '',
  referral_code TEXT UNIQUE,
  referred_by INTEGER,
  referral_source TEXT,
  referral_rewarded INTEGER DEFAULT 0,
  frozen INTEGER DEFAULT 0,
  last_trivia_date TEXT,
  weekly_polls_count INTEGER DEFAULT 0,
  weekly_challenge_week TEXT,
  weekly_challenge_claimed INTEGER DEFAULT 0,
  badges TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS redemptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  points_spent INTEGER,
  code TEXT UNIQUE,
  dollar_value REAL,
  status TEXT DEFAULT 'pending',
  expires_at TEXT,
  created_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS poll_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  poll_id TEXT,
  answer TEXT,
  answered_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS referral_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER,
  referred_id INTEGER,
  type TEXT,
  points_awarded INTEGER DEFAULT 0,
  created_at TEXT,
  FOREIGN KEY (referrer_id) REFERENCES users(user_id),
  FOREIGN KEY (referred_id) REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS viral_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calculated_at TEXT,
  total_users INTEGER,
  users_who_referred INTEGER,
  total_referrals INTEGER,
  viral_coefficient REAL,
  notes TEXT
);

-- Polls sent to users, so Telegram poll_answer updates can be matched back to a user + topic.
CREATE TABLE IF NOT EXISTS active_polls (
  telegram_poll_id TEXT PRIMARY KEY,
  user_id INTEGER,
  poll_id TEXT,
  created_at TEXT
);

-- Tracked clicks on Worker redirect links (/r/:code/:channel). No IP or raw PII stored.
CREATE TABLE IF NOT EXISTS referral_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_code TEXT NOT NULL,
  referrer_id INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'link',
  ua_hash TEXT,
  clicked_at TEXT NOT NULL,
  FOREIGN KEY (referrer_id) REFERENCES users(user_id)
);

-- Automated anti-fraud flags for admin review (/flags, /resolveflag).
CREATE TABLE IF NOT EXISTS fraud_flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  related_user_id INTEGER,
  flag_type TEXT NOT NULL,
  details TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL
);

-- Indexes: lean and idempotent. Composite indexes cover the multi-column filters/sorts;
-- rarely queried columns are intentionally left unindexed to protect D1's free write quota.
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
CREATE INDEX IF NOT EXISTS idx_referral_events_referrer ON referral_events(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referral_events_referrer_created ON referral_events(referrer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_clicks_referrer_channel ON referral_clicks(referrer_id, channel);
CREATE INDEX IF NOT EXISTS idx_fraud_flags_status_created ON fraud_flags(status, created_at DESC);

-- uReport / iReport community dispatches (Telegram + public hub API). See migrations/004_ureport.sql.
CREATE TABLE IF NOT EXISTS ureport_reporters (
  reporter_id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'Citizen',
  handle TEXT,
  reports INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'telegram',
  pending_tag TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Dispatches filed from Telegram or the web hub.
CREATE TABLE IF NOT EXISTS ureport_reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT 'uREPORT',
  body TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT 'Citizen',
  ups INTEGER NOT NULL DEFAULT 0,
  downs INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'telegram',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- One vote per voter per dispatch (switching up/down updates the row).
CREATE TABLE IF NOT EXISTS ureport_votes (
  report_id TEXT NOT NULL,
  voter_id TEXT NOT NULL,
  action TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (report_id, voter_id)
);

-- Modest fixed-window rate limits for anonymous web writes (hashed client key, no raw IP stored).
CREATE TABLE IF NOT EXISTS ureport_rate_limits (
  bucket TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

-- Lean indexes: feed is newest-first over visible rows; per-reporter history for future views.
CREATE INDEX IF NOT EXISTS idx_ureport_reports_visible_created ON ureport_reports(hidden, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ureport_reports_reporter_created ON ureport_reports(reporter_id, created_at DESC);

-- After deploying this schema (or the migration), run once so SQLite refreshes planner stats:
--   npx wrangler d1 execute guammenbot-db --remote --command "PRAGMA optimize;"

-- Verify indexes with EXPLAIN QUERY PLAN (users.user_id is the INTEGER PRIMARY KEY):
--   EXPLAIN QUERY PLAN SELECT * FROM users WHERE user_id = 1;
--     good: SEARCH users USING INTEGER PRIMARY KEY (rowid=?)
--   EXPLAIN QUERY PLAN SELECT user_id FROM users WHERE referral_code = 'GUAM123';
--     good: SEARCH users USING INDEX idx_users_referral (referral_code=?)
--   EXPLAIN QUERY PLAN SELECT user_id FROM users WHERE referred_by = 1;
--     good: SEARCH users USING INDEX idx_users_referred_by (referred_by=?)
--   EXPLAIN QUERY PLAN SELECT code FROM redemptions WHERE user_id = 1 ORDER BY created_at DESC;
--     good: SEARCH redemptions USING INDEX idx_redemptions_user_created (user_id=?)
--   EXPLAIN QUERY PLAN SELECT code FROM redemptions WHERE status = 'pending' ORDER BY created_at DESC;
--     good: SEARCH redemptions USING INDEX idx_redemptions_status_created (status=?)
--     bad:  SCAN redemptions
-- Run PRAGMA optimize; once after index changes.
