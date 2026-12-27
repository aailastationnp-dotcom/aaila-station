# Aaila Station

Simple, open-source online shop manager for a liquor and cigarette shop in Nepal.
All money is in **Nepali Rupees (NPR / Rs)** and all dates/times use **Nepal Time (`Asia/Kathmandu`)**.

Licensed under the **MIT License**. No passwords or real shop data are stored in this repository.

## Features

- **Two Sections**
  - **Liquor**: sold only as **bottles** or **cans** (name, brand, size, buying price, selling price)
  - **Cigarettes**: **1 box = 20 sticks**, sold by **stick** and **box** (defaults: Rs 25/stick, Rs 500/box — editable anytime). Selling a stick automatically opens a sealed box and shows sticks left.
- **Stock In**: supplier, items, quantity, buying price, paid and unpaid amounts
- **Sale**: records each sale as it happens, reduces stock automatically, keeps old price on old sales, never sells more than stock
- **Breakage / Expired**: removes stock and counts the cost as loss
- **Udhar**: tracks who owes you, how much, and payments received
- **Suppliers**: list of suppliers and how much you still owe
- **Expenses**: rent, salary, electricity, small shop items, others
- **Drawing**: cash or stock items taken for yourself
- **Daily Cash**: opening cash, live expected cash, closing cash, short or extra
- **Home**: today's sales, profit, expected cash, udhar, suppliers owed, and low stock
- **Safety Rules**: entries are **never deleted** (only cancelled with stock/balance reversal), no overselling, no fake seed data
- **Owner Login**: one-time username/password setup, hashed with bcrypt, session stays logged in until you log out or change password, safe password reset via recovery key or CLI script
- **Phone Friendly (PWA)**: works in Chrome, Safari, Firefox, Edge, and Samsung Internet; can be added to your phone's home screen

## Quick Start (Local Computer)

### 1. Copy environment file

```bash
cp .env.example .env
```

Edit `.env` and set a strong password in `DATABASE_URL`. For local Docker Compose, also add:

```env
POSTGRES_PASSWORD=YOUR_STRONG_PASSWORD
```

### 2. Start PostgreSQL

```bash
docker compose up -d
```

### 3. Install, create tables, build, and start

```bash
npm install
npx prisma generate
npx prisma db push
npm run build
npm run start:prod
```

Open **http://localhost:3000** in your browser. On first visit, create your owner username and password, then **write down the Recovery Key** shown once.

## Password Reset (Safe Ways)

1. **Using Recovery Key (no server access needed):** On the login screen, tap **Forgot Password? Reset with Recovery Key**, enter your username, recovery key, and new password.
2. **Using Server Terminal:**
   ```bash
   npm run reset-password -- "YourNewStrongPassword"
   ```
   This hashes the new password, logs out all old devices, and prints a new recovery key.

## Daily Automatic Backups

- **Manual one-click backup:** Go to **Settings & Backup → Download Backup Now** to download a JSON copy of all shop records.
- **Automatic daily PostgreSQL backup:** Run `chmod +x scripts/backup.sh` and add a cron job (`crontab -e`):
  ```cron
  0 23 * * * /path/to/aaila-station/scripts/backup.sh >> /path/to/aaila-station/backups/backup.log 2>&1
  ```
  (Runs every day at 11:00 PM server time and keeps the last 30 days of `.sql.gz` backups. Copy the `backups/` folder to Google Drive / another device regularly for extra safety.)

## Hosting Choices & Estimated Monthly Cost (Before Putting Online)

All options below give you **HTTPS** so the app opens safely on any Wi-Fi or mobile data:

| Option | Monthly Cost (approx.) | Best For | Notes |
| --- | --- | --- | --- |
| **Railway (App + PostgreSQL)** | **~$5–$10/mo** (~Rs 700–1,400) | Easiest setup | Free HTTPS subdomain included, 1-click Postgres, automatic restarts. |
| **Render (Web + Postgres)** | **~$7–$14/mo** (~Rs 950–1,900) | Simple managed cloud | Free starter Postgres expires after 30 days, so pick a paid DB (~$7/mo) for real shop data. |
| **VPS (Hetzner / DigitalOcean) + Caddy** | **~$4–$6/mo** (~Rs 550–850) | Lowest long-term cost & full control | Free HTTPS via Caddy (`Caddyfile.example`), run `backup.sh` via cron. Needs a cheap domain (~$10/yr) and basic Linux setup. |
| **Oracle Cloud Always Free VPS** | **$0/mo** | Free if eligible | Free ARM VM + storage, requires credit card verification and manual setup. |

> **Recommendation:** For the simplest reliable setup with real daily shop records, start with **Railway (~$5–$10/mo)** or a small **DigitalOcean/Hetzner VPS (~$5/mo) with Caddy** for automatic HTTPS.

## API Overview

All `/api/*` endpoints (except `/api/health`, `/api/auth/status`, `/api/auth/setup`, `/api/auth/login`, `/api/auth/reset-password`) require login.

- `GET /api/health`
- `GET /api/auth/status`, `POST /api/auth/setup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/change-password`, `POST /api/auth/reset-password`
- `GET|POST /api/items`, `PATCH /api/items/:id`
- `GET|POST /api/suppliers`, `GET /api/suppliers/:id`, `POST /api/suppliers/:id/payments`, `POST /api/suppliers/payments/:paymentId/cancel`
- `GET|POST /api/stock-in`, `POST /api/stock-in/:id/cancel`
- `GET|POST /api/customers`, `GET /api/customers/:id`, `POST /api/customers/:id/payments`, `POST /api/customers/payments/:paymentId/cancel`
- `GET|POST /api/sales`, `POST /api/sales/:id/cancel`
- `GET|POST /api/losses`, `POST /api/losses/:id/cancel`
- `GET|POST /api/expenses`, `POST /api/expenses/:id/cancel`
- `GET|POST /api/drawings`, `POST /api/drawings/:id/cancel`
- `GET /api/daily-cash`, `GET /api/daily-cash/history`, `POST /api/daily-cash/opening`, `POST /api/daily-cash/closing`
- `GET /api/dashboard/today`
- `GET /api/backup/export`

## License

MIT — see [LICENSE](LICENSE).
