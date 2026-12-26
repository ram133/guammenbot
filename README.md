# GuammenBot — Free Telegram Bot for Guam/Pacific Youth

Modeled after UNICEF U-Report. **100% free** (Cloudflare free tier only). No paid services, no credit card.

Repo: https://github.com/ram133/guammenbot

## Autonomous path (recommended)

1. Create bot with @BotFather → get token.
2. On any machine with Node:
   ```bash
   git clone https://github.com/ram133/guammenbot.git
   cd guammenbot
   export TELEGRAM_BOT_TOKEN='your_token_here'
   chmod +x setup.sh
   ./setup.sh
   ```
   The script handles wrangler login, D1 create, schema, deploy, secret, and webhook.

## Manual path

See original steps in previous versions or follow Cloudflare dashboard:
- Create D1 `guammenbot-db`, run `schema.sql`
- Deploy Worker from `src/index.js`
- Bind D1 as `DB`
- Set secret `BOT_TOKEN`
- Set webhook to the workers.dev URL

## GitHub Actions (after first manual deploy)

Add these secrets in the repo Settings → Secrets:
- `CLOUDFLARE_API_TOKEN` (Workers edit permission)
- `CLOUDFLARE_ACCOUNT_ID`
- `BOT_TOKEN`
- `ADMIN_IDS` (optional, your numeric Telegram ID)

Then every push to main auto-deploys.

## Commands

/start /points /polls /rewards /redeem /myrewards /help

## Prime directive

Free resources only. Cloudflare Workers + D1 free tier. No external paid APIs.
