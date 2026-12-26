# GuammenBot — Free Telegram Bot for Guam/Pacific Youth

Modeled after UNICEF U-Report. Built for **100% free** deployment on Cloudflare Workers + D1.

**MVP features included:**
- /start onboarding (age, village, optional gender, language)
- +5 points for completing onboarding
- Sample poll with +1 point
- Points balance (/points)
- Digital Factory credit redemption (1 point = $1 USD) with unique codes
- Basic rate limiting and trust score
- Admin notifications

## Prerequisites (all free)

1. Telegram account
2. Cloudflare account (free tier is enough)
3. Bot created with @BotFather

## Step-by-step deployment

### 1. Create the Telegram bot

1. Message [@BotFather](https://t.me/BotFather) on Telegram
2. Send `/newbot`
3. Name it (e.g. GuammenBot)
4. Username: `guammenbot` (or whatever is available)
5. Copy the **bot token** (looks like `123456:ABC-DEF...`)

Optional: set description, about text, and commands with BotFather.

### 2. Create Cloudflare D1 database

1. Go to [Cloudflare Dashboard](https://dash.cloudflare.com) → **Storage & Databases** → **D1**
2. Click **Create database**
3. Name: `guammenbot-db`
4. After creation, open the **Console** tab
5. Paste the entire contents of `schema.sql` and execute it

Copy the **Database ID** (UUID) from the database overview page.

### 3. Create the Worker

**Option A — Dashboard (easiest, no CLI)**

1. Dashboard → **Workers & Pages** → **Create** → **Create Worker**
2. Name it `guammenbot` (or similar)
3. Deploy the default code
4. Click **Edit code**
5. Replace everything with the contents of `src/index.js`
6. Click **Deploy**

**Option B — Wrangler CLI (recommended for updates)**

```bash
npm install -g wrangler
wrangler login
# edit wrangler.toml and put your real database_id
wrangler deploy
```

### 4. Bind D1 to the Worker

1. In the Worker → **Settings** → **Bindings**
2. **Add binding** → **D1 database**
3. Variable name: `DB` (must match the code)
4. Select `guammenbot-db`
5. Save

### 5. Add secrets / variables

Worker → **Settings** → **Variables and Secrets**

| Name          | Type   | Value                                      |
|---------------|--------|--------------------------------------------|
| BOT_TOKEN     | Secret | Your BotFather token                       |
| ADMIN_IDS     | Text   | Your Telegram numeric user ID(s), comma-separated |
| WEBHOOK_SECRET| Secret | Any long random string (optional but recommended) |

To get your Telegram user ID, message [@userinfobot](https://t.me/userinfobot).

### 6. Set the webhook

Replace placeholders and open this URL in a browser (or use curl):

```
https://api.telegram.org/bot<YOUR_BOT_TOKEN>/setWebhook?url=https://guammenbot.YOUR_SUBDOMAIN.workers.dev
```

If you set `WEBHOOK_SECRET`, add `&secret_token=YOUR_SECRET`.

You should see `{"ok":true,...}`.

### 7. Test

1. Open your bot on Telegram
2. Send `/start`
3. Complete onboarding
4. Try `/points`, `/polls`, `/rewards`

## Commands (MVP)

| Command       | Description                          |
|---------------|--------------------------------------|
| /start        | Welcome + onboarding                 |
| /points       | Show balance and stats               |
| /polls        | Sample poll (+1 point)               |
| /rewards      | Redeem points for Digital Factory    |
| /redeem 10    | Redeem exactly 10 points             |
| /myrewards    | List your codes                      |
| /help         | Help text                            |

## Anti-fraud notes (MVP)

- Daily points cap: 15
- Minimum 5 polls before first redemption
- Simple 4-hour rate limit on sample poll
- Trust score increases with activity
- Large redemptions notify admins
- Frozen flag exists in schema (set manually in D1 for now)

## Expanding later

- Real poll answer tracking via `poll_answer` updates
- Multi-question flows
- Referral system (schema ready)
- Admin commands (/pending, /fulfill, /fraud)
- Aggregate results posting
- More topics and quizzes

## Digital Factory redemption instructions (for users)

After receiving a code like `DF-GUAM-ABC123`:

1. Go to the Digital Factory store/checkout
2. Enter the code in the discount/promo field
3. $X is deducted from the total (1 point = $1)
4. Code expires in 90 days and is single-use

Admin must manually mark codes as fulfilled in the `redemptions` table when used (or build a simple webhook later).

## Free tier limits

Cloudflare Workers free:
- 100,000 requests/day
- D1 free: plenty of storage and reads for a community bot

This should handle thousands of users comfortably.

---

Built strictly with free resources only. No credit card required. No paid APIs. No external servers.
