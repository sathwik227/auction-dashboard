# Bank Auction Dashboard (TG & AP Commercial)

Monorepo for scraping **Commercial, Industrial & Factory, Residential, Land & Plot, Machinery, and Vehicle** bank property auctions in **Telangana** and **Andhra Pradesh** from **BAANKNET** (all 12 Public Sector Banks — free inspection officer phone, EMD deadline & direct link) and **FindAuction** (private lenders, NBFCs, ARCs & PSB fallback), deduplicated automatically. Sends **Commercial & Industrial-first Telegram group alerts** (with a 1-line summary for Residential, Land, Machinery & Vehicles) and serves all categories with **Last Added** filters in a Next.js dashboard.

## Project layout

- `scraper/scraper.py` — Python scraper (`requests` + `beautifulsoup4`) targeting FindAuction public commercial pages for Telangana and Andhra Pradesh
- `scraper/notifier.py` — Telegram group notifier for newly discovered listings
- `data/auctions.json` — scraped upcoming commercial listings (committed by CI)
- `dashboard/` — Next.js + Tailwind UI
- `.github/workflows/scraper.yml` — twice-daily scraper & Telegram alert automation

## Telegram Group Alerts Setup (for you & your friend)

1. **Create a bot:** Message `@BotFather` on Telegram → `/newbot` → copy the **Bot Token**.
2. **Create a group:** Create a Telegram group, add your friend and your new bot to it.
3. **Get the Group Chat ID:**
   - Send a message in the group (e.g., `/start` or `hello`).
   - Open `https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates` in your browser.
   - Look for `"chat":{"id":-100...}` (group IDs start with `-` or `-100`).
4. **Add GitHub Secrets:** In your GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**, add:
   - `TELEGRAM_BOT_TOKEN` = your bot token
   - `TELEGRAM_CHAT_ID` = your group chat ID (e.g., `-1001234567890`)
   - `DASHBOARD_URL` *(optional)* = your deployed Vercel dashboard URL

To test locally before pushing:

```powershell
$env:TELEGRAM_BOT_TOKEN='123456:ABC...'
$env:TELEGRAM_CHAT_ID='-1001234567890'
python scraper/notifier.py --test
```

> **First-run protection:** When `data/auctions.json` has no prior `findauction` records, the notifier sends a single initialization summary instead of flooding the group with hundreds of existing listings. Set `TELEGRAM_NOTIFY_INITIAL=true` only if you explicitly want the entire initial batch sent. When a run finds no new listings, a brief status update is sent (set `TELEGRAM_NOTIFY_EMPTY=false` to disable).

## Local scraper

```powershell
cd C:\tempProj\auction-dashboard
python -m venv .venv
.venv\Scripts\activate
pip install -r scraper/requirements.txt

# Scrape (skipping Telegram)
python scraper/scraper.py --no-notify

# Full backfill (all pages)
$env:SCRAPER_MAX_PAGES='50'
python scraper/scraper.py --no-notify
```

Output: `data/auctions.json` (only keeps `findauction` commercial records with `auctionDate` on or after today IST).

## Exact 10:00 AM & 7:00 PM IST Scheduling (Free via cron-job.org)

GitHub Actions `schedule` crons can be delayed by hours on free tiers. To trigger the scraper **on the dot** at **10:00 AM and 7:00 PM IST**:

1. In Vercel → **Settings → Environment Variables**, add:
   - `GITHUB_TOKEN` = GitHub fine-grained PAT with **Actions: Read & Write** on this repo
   - `CRON_SECRET` = any random secret string
2. On [cron-job.org](https://cron-job.org) (free), create 2 cron jobs pointing to:
   - `https://bank-auction-list.vercel.app/api/cron?secret=<YOUR_CRON_SECRET>`
   - Timezone: **Asia/Kolkata**, Schedule: **10:00** and **19:00** daily.

## Android Phone BAANKNET Sync (Termux, ₹0)

BAANKNET blocks non-Indian/cloud datacenter IPs (such as GitHub Actions runners), while GitHub Actions runs FindAuction 24/7. You can sync **BAANKNET** in ~10 seconds from your Android phone using **Termux + Termux:API** (both installed from **F-Droid**, not Play Store) and Android's zero-battery-drain `JobScheduler`:

```bash
pkg install -y git && git clone https://github.com/sathwik227/auction-dashboard.git ~/auction-dashboard && bash ~/auction-dashboard/scripts/setup-termux.sh
```

This schedules `scripts/run-termux-baanknet.sh` (`--baanknet-only`) every 12 hours when internet is available, keeping `data/auctions.json` enriched with free PSB officer phone numbers & EMD deadlines.

## GitHub Actions

- Workflow: `.github/workflows/scraper.yml`
- Fallback schedule: `30 4,13 * * *` UTC = **10:00 AM & 7:00 PM IST** with **`SCRAPER_MAX_PAGES=5`**
- **Full backfill:** Actions → *Daily auction scraper* → *Run workflow* → enable **Full backfill**
- Requires `contents: write` so the bot can push JSON updates

## Dashboard (local)

```bash
cd dashboard
npm install
npm run dev
```

Open http://localhost:3000

## Deploy to Vercel

1. Push this repo to GitHub.
2. [Vercel](https://vercel.com) → **Add New Project** → import the repo.
3. Set **Root Directory** to `dashboard`.
4. Deploy (defaults for Next.js are fine).
5. Optional: add environment variable  
   `NEXT_PUBLIC_AUCTIONS_JSON_URL` =  
   `https://raw.githubusercontent.com/<owner>/<repo>/main/data/auctions.json`  
   so the site refreshes data without redeploying (ISR revalidate).

## Telegram Group Commands (`/tg`, `/ap`, `/all`, `/residential`, `/land`, `/refresh`)

The Next.js app includes a serverless webhook route at `dashboard/src/app/api/telegram/route.ts` (free on Vercel's Hobby plan) so you can fetch listings on demand inside your Telegram group:

1. **Add Environment Variables in Vercel** (Project → **Settings → Environment Variables**):
   - `TELEGRAM_BOT_TOKEN` = your bot token
   - `TELEGRAM_CHAT_ID` = your group chat ID (e.g. `-1001234567890`)
   - `TELEGRAM_WEBHOOK_SECRET` *(optional)* = any random secret string
   - `GITHUB_TOKEN` *(optional, for `/refresh`)* = GitHub fine-grained PAT with **Actions: Read & Write** on this repo
   - `DASHBOARD_URL` *(optional)* = defaults to `https://bank-auction-list.vercel.app`
2. **Register the webhook with Telegram** (run once after deploying to Vercel):
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://bank-auction-list.vercel.app/api/telegram&secret_token=<YOUR-SECRET>"
   ```
3. **Register commands in `@BotFather`** (`/setcommands` → select your bot → paste):
   ```text
   tg - Telangana commercial auctions
   ap - Andhra Pradesh commercial auctions
   all - All TG & AP commercial auctions
   residential - Latest residential auctions (e.g. /residential tg)
   land - Latest land & plot auctions (e.g. /land ap)
   refresh - Run live FindAuction scrape now
   help - Show interactive command menu
   ```

## Legal

Use scraped data responsibly. Your official FindAuction login is **not** used by the scraper—only log in manually on `findauction.in` when you want to inspect full bank notices for shortlisted properties.
