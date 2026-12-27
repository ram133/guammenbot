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

(Rest of original README preserved below — full details on commands, referrals, engagement, free-tier limits, and prime directive.)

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
| /refer or /share | Referral code, tracked (`/r/:code/:ch`) and direct links, milestone overview, and a share button. |
| /referstats or /refstats | User-facing referral dashboard: tracked clicks, conversion rates, per-channel breakdown, pending friends progress (0/3, 1/3, 2/3 polls), total referral points, and milestone rewards. |
| /redeem | Redeem points for Digital Factory credit (5 polls, minimum 5 points). |
| /myrewards | Your redemption codes. |
| /settings or /prefs | Change village/island and language without restarting onboarding or earning setup points again. |
| /help | Command list. |

**Prime directive:** Free resources only. Cloudflare Workers + D1 free tier. No external paid APIs.
