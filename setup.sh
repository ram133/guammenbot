#!/usr/bin/env bash
# One-shot free setup helper for GuammenBot
# Run on a machine where you can do wrangler login and have the bot token ready.
# 100% free resources only.

set -euo pipefail

echo "=== GuammenBot Free Setup ==="
echo "Prime directive: free tier only. No paid services."

if [ -z "${TELEGRAM_BOT_TOKEN:-}" ]; then
  echo "Export TELEGRAM_BOT_TOKEN first (from @BotFather), then re-run."
  echo "Example: export TELEGRAM_BOT_TOKEN='123456:ABC...'"
  exit 1
fi

echo "1. Logging into Cloudflare (browser will open if needed)..."
npx --yes wrangler whoami >/dev/null 2>&1 || npx --yes wrangler login

echo "2. Creating D1 database..."
DB_OUT=$(npx --yes wrangler d1 create guammenbot-db 2>&1 || true)
DB_ID=$(printf '%s\n' "$DB_OUT" | grep -oE '[a-f0-9-]{36}' | head -n 1 || true)

if [ -z "$DB_ID" ]; then
  echo "Could not auto-create D1. Create it in the dashboard, copy the ID, then:"
  echo "  npx wrangler d1 execute guammenbot-db --file=schema.sql"
  exit 1
fi

echo "Database ID: $DB_ID"

# Update wrangler.toml
sed -i.bak "s/REPLACE_WITH_YOUR_D1_DATABASE_ID/$DB_ID/" wrangler.toml
rm -f wrangler.toml.bak

echo "3. Applying schema..."
npx --yes wrangler d1 execute guammenbot-db --file=schema.sql

echo "4. Deploying Worker..."
DEPLOY_OUT=$(npx --yes wrangler deploy 2>&1)
WORKER_URL=$(printf '%s\n' "$DEPLOY_OUT" | grep -oE 'https://[a-zA-Z0-9.-]+\.workers\.dev' | head -n 1 || true)

echo "5. Setting BOT_TOKEN secret..."
echo "$TELEGRAM_BOT_TOKEN" | npx --yes wrangler secret put BOT_TOKEN

if [ -n "${ADMIN_IDS:-}" ]; then
  echo "$ADMIN_IDS" | npx --yes wrangler secret put ADMIN_IDS || true
fi

if [ -n "$WORKER_URL" ]; then
  echo "6. Setting webhook to $WORKER_URL"
  curl -sS -X POST "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
    -d "url=${WORKER_URL}"
  echo ""
  echo "Done. Bot is live at $WORKER_URL"
else
  echo "Deploy finished. Manually set webhook once you have the workers.dev URL."
fi

echo "=== Setup complete. Test with /start in Telegram. ==="
