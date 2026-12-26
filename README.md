# GuammenBot — Free Telegram Bot for Guam/Pacific Youth

Modeled after UNICEF U-Report. **100% free**: Cloudflare Workers + D1 only. No paid services, no credit card, and no runtime npm dependencies.

Repo: https://github.com/ram133/guammenbot

## Setup

1. Create the bot with @BotFather and copy the token.
2. Create D1 database `guammenbot-db` and put its id in `wrangler.toml`.
3. Fresh database: `npx wrangler d1 execute guammenbot-db --remote --file=schema.sql`
4. Existing database from the original schema: apply the migration once (below).
5. Set secrets: `BOT_TOKEN`, and optionally `ADMIN_IDS` (comma-separated Telegram numeric ids).
6. Optional var: `BOT_USERNAME` (without @). If unset, the bot looks up its username with Telegram `getMe` once per Worker isolate.
7. Deploy, then set the Telegram webhook to the workers.dev URL. Include `poll_answer` if you customize `allowed_updates` (Telegram includes it by default).

Pushes to `main` auto-deploy through GitHub Actions when `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, and `BOT_TOKEN` are configured.

## Upgrade an existing D1 database

```bash
npx wrangler d1 execute guammenbot-db --remote --file=migrations/002_engagement_upgrade.sql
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
| /refer or /share | Referral code, channel links, and a share button. |
| /redeem | Redeem points for Digital Factory credit (5 polls, minimum 5 points). |
| /myrewards | Your redemption codes. |
| /settings or /prefs | Change village/island and language without restarting onboarding or earning setup points again. |
| /help | Command list. |

Admin commands (only ids in `ADMIN_IDS`): `/pending`, `/fulfill <code>`, `/freeze <user_id>`, `/unfreeze <user_id>`, `/stats`.

## Engagement features

- **Onboarding**: age, village quick-picks (Dededo, Tamuning / Tumon, Yigo, Mangilao, Barrigada, Hagåtña, Saipan, or type your own), optional gender, language. The +5 setup bonus is granted only when onboarding first becomes complete.
- **Polls**: 12 rotating Guam/Pacific topics. Sent polls are stored in `active_polls`. Telegram `poll_answer` records the choice in `poll_answers`, awards +1 once per poll, updates streaks and the weekly challenge, and checks the referral bonus.
- **Referrals**: `/start ref_<CODE>` and `/start ref_<CODE>_<channel>` (`tg`, `ig`, `wa`, `fb`, `tt`). After the new user answers 3 polls, the referrer gets +3 and the new user gets +2, once, guarded by `referral_rewarded`.
- **Streaks (ChST, UTC+10)**: a poll or daily trivia counts. Missing exactly one day uses one Streak Freeze automatically when one is available. Milestone bonuses: 3 days +2, 7 days +4, 14 days +6, 30 days +10, within the daily point cap.
- **Badges**: `first_poll`, `polls_5`, `trivia_starter`, `streak_7`, `streak_30`, `first_referral`.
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
```

## Free-tier guardrails

- Cloudflare Workers free: 100,000 requests/day, 10 ms CPU per request.
- D1 free: 5,000,000 rows read/day, 100,000 rows written/day, 5 GB storage.
- Telegram: about 1 message/second per chat and about 30 messages/second globally. The bot spaces sends and retries once after HTTP 429 using `retry_after` (capped at 5 seconds).

Hot paths read the user once and batch related writes. Keep future features inside these limits.

## Prime directive

Free resources only. Cloudflare Workers + D1 free tier. No external paid APIs.
