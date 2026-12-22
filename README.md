# Chakra Crackers — Diwali Fund app

Customer app and admin panel for the Chakra Crackers Diwali chit fund, served at `app.chakracrackers.com`.
Customers join a plan, pay by UPI QR, upload the payment screenshot, and track their months.
Admins verify screenshots, manage registrations, chase overdue payers on WhatsApp and print billing slips.

No payment gateway and no paid SMS/WhatsApp API: WhatsApp messages open as `wa.me` links; email is optional (SMTP).

## Stack

Node.js 24 · Express 5 · EJS (server-rendered) · SQLite via Node's built-in `node:sqlite` · Tailwind CSS (built once into `public/app.css`).
One process, one Railway volume. Uses about 65 MB RAM.

## Run locally

```
npm install
copy .env.example .env      # then edit ADMIN_EMAIL / ADMIN_PASSWORD
npm run build:css           # only after changing views or styles
npm run seed                # optional demo data
npm run dev
```

- Customer app: http://localhost:3000 (demo customers 9000000001–3, password `demo1234`)
- Admin: http://localhost:3000/admin
- Tests: `npm test`

`public/app.css` is committed, so the server never needs Tailwind. Run `npm run build:css` and commit the result whenever you change a view or `src/styles.css`.

## Deploy on Railway

1. Push this folder to a GitHub repo (or use `railway up` from the folder).
2. In Railway: **New project → Deploy from GitHub repo**. It builds from the `Dockerfile` (see `railway.json`).
3. **Add a volume** to the service, mount path `/data`. The database, uploaded screenshots and nightly backups live there.
4. **Variables:**
   - `APP_URL` = `https://app.chakracrackers.com`
   - `ADMIN_EMAIL`, `ADMIN_PASSWORD` — the first admin is created on first start (only if no admin exists). Change the password after logging in.
   - Optional email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (Gmail: smtp.gmail.com, 587, an app password).
   - `NODE_ENV=production` and `DATA_DIR=/data` are already set in the Dockerfile.
5. **Settings → Networking → Custom domain:** add `app.chakracrackers.com`, then add the CNAME record Railway shows at the domain's DNS.
6. Health check: `/healthz`. Keep **1 replica** (SQLite is a single file on the volume).
7. On the WordPress site, point the "View Chit Plans" button to `https://app.chakracrackers.com/plans`.

## First-time setup (admin)

1. **Seasons & plans:** create "Diwali 2027" — last installment month, due day, amounts, terms — and tick *Open for joining*.
2. **Settings:** UPI ID, payee name, upload the UPI QR image and logo, WhatsApp number.
3. **Settings → Import CSV:** bring in the WordPress registrations (columns: `reg_no, name, phone, scheme` required; `email, address, city, pincode, start, end, status` like `1/10`, `remarks`, `joined_on` optional). Imported customers have no password; use *Set password* on their registration and send it on WhatsApp.

## How it works

- **Months** = join month to the season's last month (Dec '26 → Sep '27 = 10). **Bonus** = one month's amount. **Total** = amount × months + bonus.
- **Registration number:** `CHIT{year}{join-month letter}{sequence}`, e.g. `CHIT2027D0058`, the first free number from *Settings → Registration numbers start from*. Logic in `src/chit.js` (`nextRegNo`).
- **Payments:** customer uploads a screenshot → *Pending* → admin approves (month marked paid) or rejects with a reason. Admins can also record cash payments. A repeated UTR is flagged.
- **Overdue:** a month is overdue after its due date plus the season's grace days. The first month is due on the joining day.
- **Hourly job:** clears expired sessions, writes a daily database backup to `/data/backups` (keeps 7), and sends email reminders 3 days before, on, and 2 days after the due date (only if SMTP is set).
- **Dispatch:** once every month is paid, a chit appears under *Dispatch → To pack*. Admins move it Packed → Shipped → Delivered (with an optional note such as the LR number) and can send the customer a WhatsApp update. The customer sees a delivery tracker on Home.
- **Collections:** approved payments by approval date, split by UPI / cash / other, with CSV export. Imported old payments are left out.
- **Reminder log:** every automatic email reminder (sent or failed) and every WhatsApp reminder opened from the Overdue page.

## Files

```
src/server.js        app setup, security headers, error pages
src/chit.js          money and date rules (tested in tests/chit.test.js)
src/data.js          shared queries
src/auth.js          sessions, CSRF, rate limiting, passwords
src/routes/customer.js, src/routes/admin.js
src/migrations/      SQL schema
views/               EJS templates (customer/, admin/, print/)
```
