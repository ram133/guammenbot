# GuammenBot — Free Telegram U-Report Bot for Guam & Pacific Youth

> **Free, self-hosted Telegram bot** for Guam/Pacific youth engagement. Modeled after UNICEF U-Report. Runs 100% on Cloudflare Workers + D1 free tier. Points, polls, referrals, leaderboards, and Digital Factory redemption — zero cost, no paid services.

**Keywords for search:** Telegram bot, Guam, Pacific youth, free bot, Cloudflare Workers, D1, open source, referral system, U-Report, Chamorro, points system, self-hosted.

**Repo:** https://github.com/ram133/guammenbot  
**Bot:** https://t.me/guammenbot

Modeled after UNICEF U-Report. **100% free**: Cloudflare Workers + D1 only. No paid services, no credit card, and no runtime npm dependencies.

## Setup

1. Create the bot with @BotFather and copy the token.
2. Create D1 database `guammenbot-db` and put its id in `wrangler.toml`.
3. Fresh database: `npx wrangler d1 execute guammenbot-db --remote --file=schema.sql`
4. Existing database from the original schema: apply the migration once (below).
5. Set secrets: `BOT_TOKEN`, `WEBHOOK_SECRET`, and `ADMIN_IDS` (comma-separated Telegram numeric user IDs for admin tools):
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put WEBHOOK_SECRET
   npx wrangler secret put ADMIN_IDS   # e.g. 123456789,987654321
   ```
   Or configure them in Cloudflare Dashboard → Workers & Pages → `guammenbot` → Settings → Variables and Secrets.
6. Optional vars: `BOT_USERNAME` (without @; auto-detected via `getMe` if unset) and `PUBLIC_URL` (defaults to `https://guammenbot.3659745.workers.dev` for tracked `/r/:code/:channel` referral links).
7. Deploy, then set the Telegram webhook to the workers.dev URL. Include `poll_answer` if you customize `allowed_updates` (Telegram includes it by default).

Pushes to `main` auto-deploy through GitHub Actions when `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `BOT_TOKEN` are configured.

## Upgrade an existing D1 database

```bash
# Engagement upgrade (from original schema):
npx wrangler d1 execute guammenbot-db --remote --file=migrations/002_engagement_upgrade.sql
# Referral system upgrade (click tracking, fraud flags, indexes — idempotent):
npx wrangler d1 execute guammenbot-db --remote --file=migrations/003_referral_upgrade.sql
# uReport / iReport dispatches (reporter profiles, reports, votes, rate limits — idempotent):
npx wrangler d1 execute guammenbot-db --remote --file=migrations/004_ureport.sql
npx wrangler d1 execute guammenbot-db --remote --command "PRAGMA optimize;"
```

The migration adds engagement columns, the `active_polls` table, and indexes. SQLite cannot add a column only if missing, so running the `ALTER TABLE` lines a second time reports "duplicate column name". That means the column is already there. The `CREATE TABLE IF NOT EXISTS` and `CREATE INDEX IF NOT EXISTS` statements are safe to re-run.

## Commands

| Command | What it does |
| --- | --- |
| /start | Warm Håfa Adai welcome. New users get 4-step setup with village quick-picks. Returning users see streak, points, and a quick-action menu. |
| /polls | Send the next Guam youth poll. Points are awarded when the answer arrives. |
| /trivia or /game | Daily Guam/Pacific trivia, same question for everyone each ChST day. |
| /streak or /freeze | Current and longest streak, Streak Freezes, and an optional freeze purchase (2 points, max 3). |
| /challenge | This week's optional community challenge (+3 points). |
| /chamorro or /tip | Chamorro word or phrase of the day. |
| /points | Profile: points, polls, streaks, freezes, progress, badges. |
| /badges | Earned and upcoming badges. |
| /rank, /leaderboard, /top | Top Villages first, plus Overall and Weekly views. |
| /results | Anonymous vote counts and percentage bars. |
| /refer or /share | Referral code, tracked (`/r/:code/:ch`) and direct links, milestone overview, and an A/B-tested share button (`tg-a` / `tg-b`). |
| /referstats or /refstats | User-facing referral dashboard: tracked clicks, conversion rates, per-channel breakdown, pending friends progress (0/3, 1/3, 2/3 polls), total referral points, and milestone rewards. |
| /redeem | Redeem points for Digital Factory credit (5 polls, minimum 5 points). |
| /myrewards | Your redemption codes. |
| /settings or /prefs | Change village/island and language without restarting onboarding or earning setup points again. |
| /help | Command list. |

### uReport / iReport commands

These match what the public hub at https://ram133.github.io/ureport/ advertises. They work even before Guammen setup is finished. `/start` and `/help` stay the GuammenBot menus.

| Command | What it does |
| --- | --- |
| /ureport <text> | File a community dispatch. Send `/ureport` alone and the next message becomes the report. |
| /ireport <text> | File a breaking alert, same flow as `/ureport`. |
| /status | Your reporter rank, reports filed, and community score. |
| /quiz | Quick multiple-choice Guam question with answer buttons. |
| /fact | A random Guam fact. |
| /hub, /live, /web | Link to the live uReport hub. |

Dispatches get 👍 Credible / 👎 Unverified buttons. Each person has one vote per dispatch and can switch it. Report text and names are HTML-escaped. Each reporter can file 5 dispatches per 10 minutes.

Reporter profiles, dispatches, and votes live in D1 (`ureport_reporters`, `ureport_reports`, `ureport_votes`, `ureport_rate_limits`), shared with the hub.

### uReport hub JSON API

Served by this Worker at `https://guammenbot.3659745.workers.dev/api/...` with CORS for `https://ram133.github.io`. These routes do not use the Telegram webhook secret. `POST /` (the webhook) still returns 401 without the secret header.

| Route | Purpose |
| --- | --- |
| GET /api/feed | Latest 30 visible dispatches as JSON `{ ok, dispatches: [...] }` |
| GET /api/status?id=<reporter id> | Reporter profile, rank, reports, score |
| POST /api/signup | `{ name, handle, id }` creates or returns a web reporter profile |
| POST /api/report | `{ tag, body, name, userId }` files a web dispatch |
| POST /api/vote | `{ dispatchId, voterId, action }` records a credible/unverified vote |

Web writes are rate limited per hashed client address (no raw IP is stored). Web reporter IDs cannot be all digits, so the web cannot post as a Telegram reporter.

Admin commands (only numeric Telegram user IDs in `ADMIN_IDS`):
- `/pending` — list pending Digital Factory redemptions
- `/fulfill <code>` — mark a redemption fulfilled and notify the user
- `/freeze <user_id>` / `/unfreeze <user_id>` — pause or restore point earning for an account
- `/flags` — inspect open automated anti-fraud flags (`velocity_cap`, `fast_referral_completion`)
- `/resolveflag <id>` (alias `/clearflag <id>`) — mark a fraud flag resolved
- `/stats` — users, onboarded count, poll answers, referrals, tracked clicks, pending redemptions, and open fraud flags
- `/viral` (alias `/kfactor`) — compute and record K-factor in `viral_metrics`

## Engagement features

- **Onboarding**: age, village quick-picks (Dededo, Tamuning / Tumon, Yigo, Mangilao, Barrigada, Hagåtña, Saipan, or type your own), optional gender, language. The +5 setup bonus is granted only when onboarding first becomes complete.
- **Polls**: 12 rotating Guam/Pacific topics. Sent polls are stored in `active_polls`. Telegram `poll_answer` records the choice in `poll_answers`, awards +1 once per poll, updates streaks and the weekly challenge, and checks the referral bonus.
- **Referrals & click tracking**:
  - Tracked redirect links `GET /r/:code/:channel` log non-PII clicks to `referral_clicks` (code, referrer, channel, short UA hash — no raw IP) and return HTTP 302 to `https://t.me/<bot>?start=ref_<CODE>_<channel>`.
  - Share copy uses a lightweight per-user A/B split tagged via channels `tg-a` and `tg-b` so `/referstats` and `referral_clicks` track performance without extra schema.
  - After a referred user answers 3 polls, the referrer gets **+3 points** and the new user gets **+2 points**, bypassing `DAILY_POINT_CAP` so referral rewards are never lost (while still respecting frozen accounts).
  - **One-time referral milestones** (tracked via badges and logged in `referral_events`): **3 referrals** → +5 pts (`referrals_3`), **5 referrals** → +10 pts + 1 Streak Freeze (`referrals_5`), **10 referrals** → +20 pts + 1 Streak Freeze (`referrals_10`).
  - **Anti-fraud**: daily rewarded-referral velocity cap (`MAX_REFERRALS_PER_DAY = 5` per ChST day; excess referrals are deferred and flagged) and fast-completion timing check (`< 30s` from join to 3 polls), logged to `fraud_flags` for admin review via `/flags`.
- **Streaks (ChST, UTC+10)**: a poll or daily trivia counts. Missing exactly one day uses one Streak Freeze automatically when one is available. Milestone bonuses: 3 days +2, 7 days +4, 14 days +6, 30 days +10, within the daily point cap.
- **Badges**: `first_poll`, `polls_5`, `trivia_starter`, `streak_7`, `streak_30`, `first_referral`, `referrals_3`, `referrals_5`, `referrals_10`.
- **Leaderboards**: Top Villages by points and members, Top Voices by points and streak (display name and village, never raw user ids), and this week's poll activity. A per-user, per-view cooldown of about 20 seconds lives in memory and does not write to D1.
- **Results**: anonymized counts from `poll_answers`.

## UX approach

Copy is aligned with Self-Determination Theory: participation is optional, feedback names the points earned and the distance to the next badge, streak milestone, and redemption unlock, and leaderboards lead with village and community contribution. `/settings` lets people update village and language anytime. Streak notes are supportive choices, and the 4-hour poll spacing and 15-point daily cap are described as fair free-tier pacing.

## Indexes

`users.user_id` is the `INTEGER PRIMARY KEY`.

- `idx_users_referral` on `users(referral_code)`
- `idx_users_referred_by` on `users(referred_by)`
- `idx_users_points` on `users(points DESC)`
- `idx_users_village_points` on `users(village, points DESC)`
- `idx_users_weekly` on `users(weekly_challenge_week, weekly_polls_count DESC)`
- `idx_users_last_activity` on `users(last_activity)`
- `idx_redemptions_user_created` on `redemptions(user_id, created_at DESC)`
- `idx_redemptions_status_created` on `redemptions(status, created_at DESC)`
- `idx_redemptions_code` on `redemptions(code)`
- `idx_poll_answers_poll_user` on `poll_answers(poll_id, user_id)`
- `idx_poll_answers_user_answered` on `poll_answers(user_id, answered_at DESC)`
- `idx_referral_events_referrer_created` on `referral_events(referrer_id, created_at DESC)`
- `idx_referral_clicks_referrer_channel` on `referral_clicks(referrer_id, channel)`
- `idx_fraud_flags_status_created` on `fraud_flags(status, created_at DESC)`
- `idx_ureport_reports_visible_created` on `ureport_reports(hidden, created_at DESC)`
- `idx_ureport_reports_reporter_created` on `ureport_reports(reporter_id, created_at DESC)`

After deploying the schema or migration, run `PRAGMA optimize;` once.

### Check query plans

```sql
EXPLAIN QUERY PLAN SELECT * FROM users WHERE user_id = 1;
-- good: SEARCH users USING INTEGER PRIMARY KEY (rowid=?)

EXPLAIN QUERY PLAN SELECT user_id FROM users WHERE referral_code = 'GUAM123';
-- good: SEARCH users USING INDEX idx_users_referral (referral_code=?)

EXPLAIN QUERY PLAN SELECT user_id FROM users WHERE referred_by = 1;
-- good: SEARCH users USING INDEX idx_users_referred_by (referred_by=?)

EXPLAIN QUERY PLAN SELECT code FROM redemptions WHERE user_id = 1 ORDER BY created_at DESC;
-- good: SEARCH redemptions USING INDEX idx_redemptions_user_created (user_id=?)

EXPLAIN QUERY PLAN SELECT code FROM redemptions WHERE status = 'pending' ORDER BY created_at DESC;
-- good: SEARCH redemptions USING INDEX idx_redemptions_status_created (status=?)
-- bad:  SCAN redemptions

EXPLAIN QUERY PLAN SELECT channel, COUNT(*) FROM referral_clicks WHERE referrer_id = 1 GROUP BY channel;
-- good: SEARCH referral_clicks USING COVERING INDEX idx_referral_clicks_referrer_channel (referrer_id=?)

EXPLAIN QUERY PLAN SELECT COUNT(*) FROM referral_events WHERE referrer_id = 1 AND created_at >= '2026-12-26T14:00:00.000Z';
-- good: SEARCH referral_events USING COVERING INDEX idx_referral_events_referrer_created (referrer_id=? AND created_at>?)

EXPLAIN QUERY PLAN SELECT id, flag_type FROM fraud_flags WHERE status = 'open' ORDER BY created_at DESC LIMIT 20;
-- good: SEARCH fraud_flags USING INDEX idx_fraud_flags_status_created (status=?)
```

## Free-tier guardrails

- Cloudflare Workers free: 100,000 requests/day, 10 ms CPU per request.
- D1 free: 5,000,000 rows read/day, 100,000 rows written/day, 5 GB storage.
- Telegram: about 1 message/second per chat and about 30 messages/second globally. The bot spaces sends and retries once after HTTP 429 using `retry_after` (capped at 5 seconds).

Hot paths read the user once and batch related writes. Keep future features inside these limits.

## Prime directive

Free resources only. Cloudflare Workers + D1 free tier. No external paid APIs.
