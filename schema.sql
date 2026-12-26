-- schema.sql for Cloudflare D1
-- Run this in the D1 console after creating the database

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
  last_streak_date TEXT,
  flags TEXT DEFAULT '',
  referral_code TEXT UNIQUE,
  referred_by INTEGER,
  frozen INTEGER DEFAULT 0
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

CREATE INDEX IF NOT EXISTS idx_users_referral ON users(referral_code);
CREATE INDEX IF NOT EXISTS idx_redemptions_code ON redemptions(code);
CREATE INDEX IF NOT EXISTS idx_redemptions_user ON redemptions(user_id);
CREATE INDEX IF NOT EXISTS idx_referral_events_referrer ON referral_events(referrer_id);
