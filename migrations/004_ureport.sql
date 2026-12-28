-- migrations/004_ureport.sql
-- uReport / iReport community dispatches merged into GuammenBot.
-- Shared store for Telegram (/ureport, /ireport, votes) and the public hub
-- (https://ram133.github.io/ureport/ via /api/* on the guammenbot Worker).
-- Safe to run on an existing GuammenBot D1 database (all statements are idempotent).
-- Run once:
--   npx wrangler d1 execute guammenbot-db --remote --file=migrations/004_ureport.sql
--   npx wrangler d1 execute guammenbot-db --remote --command "PRAGMA optimize;"

-- Reporter profiles. reporter_id is the numeric Telegram user id for Telegram users,
-- or a web id (web_...) created by the hub sign-up.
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
