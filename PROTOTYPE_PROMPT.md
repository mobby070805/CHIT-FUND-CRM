# Build prompt — Chakra Crackers Diwali Fund App

Copy everything below the line into a new Claude Code session opened in this folder.

---

Build a small, efficient web app for **Chakra Crackers (Sivakasi)**: a Diwali crackers chit fund ("Diwali Fund"). Customers save a fixed amount every month and get crackers before Diwali, plus one month's amount free as a bonus. The client runs this today as a WordPress plugin; this app replaces it as a standalone app with its own admin panel.

It will live at **app.chakracrackers.com** (the website chakracrackers.com already exists and is not part of this job; its "View Chit Plans" button will link to `app.chakracrackers.com/plans`). It will be deployed on **Railway on the smallest instance**, so keep the code minimal, the dependencies few and the memory use low. Do not add features beyond this brief.

## 1. Hard constraints

- **No payment gateway.** Customers pay by scanning the business's UPI QR code (or tapping a UPI deep link), then upload a screenshot of the payment. An admin checks it and approves it. Only then is the month marked paid.
- **No paid messaging APIs.** No SMS OTP, no WhatsApp Business API. WhatsApp is used only through free `https://wa.me/<number>?text=...` click-to-chat links. Email (SMTP, e.g. Gmail app password) is optional and switched on only if SMTP env vars are set.
- **One Railway service, one volume.** Target under 120 MB RAM at idle.
- **Stack (keep exactly this, nothing heavier):**
  - Node.js 20+, Express, server-rendered **EJS** templates.
  - **SQLite** via `better-sqlite3` (WAL mode), plain SQL with a tiny migrations folder. No ORM.
  - Tailwind CSS built once at build time with the Tailwind CLI into one static CSS file. No CSS-in-JS, no React, no SPA. A few lines of vanilla JS where needed (tabs, image preview, copy button, client-side image compression).
  - Sessions: `express-session` with a SQLite session store, httpOnly + secure + sameSite=lax cookies.
  - `bcryptjs`, `helmet`, `compression`, `multer` (uploads), `express-rate-limit` (login + upload routes), CSRF tokens on every form (a small hand-rolled double-submit token is fine).
  - PDFs: **no Puppeteer.** Receipts and billing slips are print-optimised HTML pages; the "Download PDF" button calls `window.print()` with a `@media print` stylesheet.
  - Scheduled work: one `setInterval` that runs once an hour inside the web process (no separate worker, no Redis).
- Data lives on a Railway volume mounted at `DATA_DIR` (default `/data`): `DATA_DIR/app.db` and `DATA_DIR/uploads/`. Uploads are **never** served as public static files; they are streamed through an authenticated route.
- A nightly SQLite backup (`VACUUM INTO DATA_DIR/backups/app-YYYY-MM-DD.db`, keep the last 7).
- `GET /healthz` returns 200 for Railway's health check.
- Env vars: `PORT`, `DATA_DIR`, `SESSION_SECRET`, `APP_URL`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (used only to seed the first admin if none exists), optional `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`. Add `.env.example`, a `railway.json` / Nixpacks-friendly `npm start`, and a short `README.md` with deploy steps (create service, add volume at `/data`, set env vars, add custom domain `app.chakracrackers.com`).

## 2. How the chit works (business rules)

Model it on how the client's WordPress data already behaves:

- A **Season** is one Diwali, e.g. "Diwali 2027". It has a **collection end month** (e.g. Sep 2027), a **due day** of each month (default the 5th), the list of allowed **monthly amounts** (admin-editable; current live amounts include ₹400, ₹500 and ₹1,000; the planned range is ₹300 to ₹2,500), joining open/closed, a minimum number of months to allow joining, and terms & conditions text.
- When a customer joins, the chit starts in the **current month** and runs to the season's end month inclusive. That count is the chit's **months**. Example: join in Dec 2026, end Sep 2027 → 10 months.
- **Bonus** = one month's amount, credited when all months are paid. **Grand total** = amount × months + bonus. Examples from live data: ₹500 × 10 + ₹500 = ₹5,500; ₹400 × 10 + ₹400 = ₹4,400; ₹1,000 × 10 + ₹1,000 = ₹11,000; a Jan 2026 joiner on ₹500 × 9 → ₹5,000.
- The status shown everywhere is **paid months / total months**, e.g. `1/10`, `9/9`.
- A customer may pay 1 to 3 months at once (never more than the months still pending). Paid months fill in order from the first unpaid month.
- A month is **Overdue** when its due date has passed and it is unpaid. No late fee by default; overdue months can still be paid until the end month. (Make the grace days a season setting, default 0.)
- A customer can hold more than one chit (e.g. two amounts, or a new season).
- **Registration number** format, matching existing records: `CHIT{seasonYear}{joinMonthLetter}{4-digit sequence}`, e.g. `CHIT2027D0057` (Diwali 2027, joined in December, #57) and `CHIT2026J0095`. The sequence is per season and continues from the highest imported number. Keep the generator in one function so the format is easy to change.
- Chit status: `active`, `completed` (all months paid), `delivered`, `cancelled`.

## 3. Payment flow (UPI QR + screenshot)

1. Customer opens **Pay**, picks the chit (if more than one) and 1–3 months. The amount is calculated.
2. The page shows the business's **UPI QR image** (uploaded by admin), the **UPI ID** with a copy button, the payee name, and on mobile an **"Open UPI app"** button using `upi://pay?pa=<upiId>&pn=<payee>&am=<amount>&cu=INR&tn=<regNo>`.
3. Customer uploads the payment **screenshot** (required) and may type the **UTR / transaction ID** (optional). Compress the image in the browser before upload (canvas → JPEG, max 1600 px, quality 0.75), and enforce a 5 MB server limit and image MIME types only (check the file's magic bytes, not just the extension).
4. The payment is saved as **Pending verification**. The customer sees "Submitted, we'll confirm shortly" and the months show as *Verifying* on their schedule.
5. Admin sees it in the **Verification queue**, views the screenshot full-size, and clicks **Approve** or **Reject** (reason required, shown to the customer). Warn the admin if the same UTR was already used on another payment.
6. On approval the months become Paid, the chit's paid count updates, and a receipt is available. The admin gets a **"Send receipt on WhatsApp"** button (wa.me link to the customer with a short message and the receipt link). If SMTP is set and the customer has an email, email the receipt automatically.
7. Admins can also **record an offline payment** (cash / UPI received directly) on any chit, with optional note and screenshot, approved immediately.

## 4. Customer app (mobile-first)

Public pages need no login. Everything else is behind a customer login. Bottom navigation on mobile: **Home, Schedule, Pay, Profile**.

1. **Plans** `/plans` (public) — Season title, the dates ("10 months · Dec '26 – Sep '27 · due on the 5th"), benefit chips (1 month bonus, free shipping, discount on price list — text editable in settings), then one card per amount: "₹500 / month · You pay ₹5,000 · Bonus ₹500 · You get ₹5,500" with **Select**. If joining is closed, say so.
2. **Plan details** `/plans/:amount` — summary card (You pay / Chakra bonus / Total value), benefits list, payment schedule (first installment today, then every month on the due day, last installment month), collapsible "What if I miss a month?" and "Terms & conditions". Button **Join this plan** (goes to register if logged out, otherwise creates the chit).
3. **Register** `/register` — Full name, Mobile (WhatsApp) number (unique, 10 digits, +91), Email (optional), Address, City, Pincode, Password (min 6), "I agree to the terms" checkbox. Creates the customer and the chit, then goes straight to Pay for the first installment.
4. **Login** `/login` — Mobile number + password. "Forgot password?" opens WhatsApp chat to the business (admin resets it from the admin panel). Rate-limit to 5 attempts per 15 minutes per IP + number.
5. **Home** `/` — "Vanakkam, {name}". Amber banner if a month is due within 3 days or overdue. Active chit card: plan ("₹1,000 × 10 months"), progress bar with "4 of 10 months paid · 40%", Paid ₹ / Pending ₹, next due date and amount with **Pay now**. Notice card if a payment is awaiting verification or was rejected (with reason). Small stats: months pending, bonus, total value. Recent payments (last 3). "Join another plan" link.
6. **Schedule** `/schedule` — Paid / Pending / Bonus totals, then every month as a row: Paid (date, amount, method), Verifying, Due / Overdue (with Pay button), Upcoming, and the final "+1 Chakra bonus month". Link **Statement** opens the billing slip (section 6).
7. **Pay** `/pay` — section 3.
8. **Profile** `/profile` — name, mobile, email, delivery address (editable), change password, My chits (active + past, with status pills), Payment receipts list, Help (WhatsApp chat link), Terms, Logout.
9. **Receipt** `/receipts/:id` — printable receipt for one approved payment.

## 5. Admin panel (desktop-first, works on tablet)

`/admin/*`, separate login (email + password). Admin users table; any admin can add another admin or reset passwords. Sidebar: Dashboard, Verifications (count badge), Registrations, Overdue, Seasons & plans, Settings.

1. **Dashboard** — stat cards: active chits, collected this month (₹), pending verifications, overdue chits; list of the latest 10 submissions.
2. **Verifications** — queue of pending payments (oldest first): screenshot thumbnail (click to enlarge), customer, reg no, months, amount, UTR, submitted time, Approve / Reject.
3. **Registrations** — replicate the current WordPress screen: filters **Year**, **Month**, **Date** (join date) + **Apply**, a search box (name, registration no, phone, email), an item count badge, and a table with columns **Registration No, Name, Email, Scheme (₹ pill), Phone, Total, Status (paid/total pill), Actions**. Actions: View, Edit, Print billing slip, Download PDF (print), WhatsApp (send slip link), Delete (soft delete with confirm). Server-side pagination, 25 per page. **Export CSV** of the filtered list. **+ New registration** for walk-in customers (find existing customer by phone or create one).
4. **Registration detail** — customer block, chit details, the monthly payment grid (same as the billing slip), payment history with screenshots and who approved them, **Record payment**, edit remarks, change status (completed / delivered / cancelled), **Reset customer password** (shows a temporary password once, with a WhatsApp button to send it).
5. **Overdue** — chits with overdue months: name, phone, reg no, overdue months and amount, last payment date, and a **Remind on WhatsApp** button that opens wa.me with a prefilled message ("Hi {name}, your Diwali Fund installment of ₹{amount} (Month {n} of {total}) was due on {date}. Paid so far ₹{paid}, pending ₹{pending}. Pay here: {APP_URL}/pay"). Message template editable in settings. Mark "Reminded on {date}".
6. **Seasons & plans** — create/edit seasons (section 2 fields), set which season is open for joining.
7. **Settings** — business name, logo, phone, email, website, WhatsApp number, UPI ID, payee name, UPI QR image, benefit chips text, billing slip remarks default (e.g. "10 Month Scheme. Delivery free until pickup location."), WhatsApp message templates, slip footer text. Admin users. **Import CSV**.
8. **Import from WordPress** — upload a CSV of existing registrations (reg no, name, email, phone, address, scheme amount, start month, end month, months paid, remarks). Preview the first 20 rows with validation errors, then import: create customers (dedupe by phone), chits with the original registration numbers, and one "imported" payment record covering the months already paid. Imported customers get no password until an admin resets it.

Optional email reminders (only if SMTP is configured and the customer has an email and reminders enabled): the hourly job sends one email 3 days before the due date, on the due date, and 2 days after if still unpaid. Log each send in a `reminder_log` table so nothing is sent twice.

## 6. Billing slip (must match the client's current PDF)

`/slip/:regNo` (admin or the owning customer). A4 portrait, print-ready:

- Header: logo + "CHAKRA CRACKERS {season year} (SIVAKASI)" in red on the left; phone, email, website on the right (from settings: +91 9080939150, chakracrackers@gmail.com, www.chakracrackers.com). Divider.
- Two boxes: **Customer** (Name, Address, Contact) and **Chit Details** table (Registration No, Scheme ₹, Year, Start e.g. DEC'26, End e.g. SEP'27, Remarks).
- **Monthly Payment Status**: one small box per month labelled `DEC'26`, `JAN'27` … showing **Y** (green, green border) when paid, `-` otherwise.
- A bar with **Bonus: ₹500.00** on the left and **Total: ₹5,500.00** on the right.
- **Chit Summary** box with red border: Total Months ("10 + 1 Bonus"), Paid Months, Pending Months, Bonus, **Grand Total** in red.
- Footer: "This is a computer generated chit billing slip and does not require signature." and "Generated: {date time}".
- Indian number formatting everywhere (₹5,500.00, ₹1,00,000).

## 7. Design — same visual language as PowerMyCRM / Power My Tutor

Use these tokens in `tailwind.config.js`; pages must not invent their own colours or radii.

| Token | Value | Use |
|---|---|---|
| `cream` | `#F5F1EA` | App background, admin sidebar |
| `surface` | `#FFFFFF` | Cards, inputs, tables |
| `ink` | `#1C1917` | Text, active nav pill, dark banners |
| `ink-soft` | `#44403C` | Labels |
| `ink-muted` | `#78716C` | Secondary text |
| `ink-faint` | `#A8A29E` | Placeholders |
| `line` | `rgba(28,25,23,0.10)` | Card borders, dividers |
| `line-strong` | `rgba(28,25,23,0.15)` | Input and ghost-button borders |
| `brand` | `#EA5A2A` | Primary action only |
| `brand-hover` | `#D64C1F` | Primary hover |
| `green` / `green-soft` | `#168A4C` / `#E8F3EA` | Paid, positive pills |
| `amber` / `amber-soft` | `#B54708` / `#FEF0C7` | Due soon, overdue, verifying |
| `danger` | `#B42318` | Delete, reject, errors |

- Fonts: **Sora** 600/700 for page titles, card titles and big ₹ numbers (letter-spacing −0.025em); **Inter** 400/500/600 for everything else. Load from Google Fonts with `display=swap`, only those weights.
- Scale: page title 28px (22px on mobile), card title 17px, body 14px, table 13.5px, caption 12px, overline 11px uppercase with 0.08em tracking.
- Buttons and pills fully rounded (9999px), 8×16 padding, 14px/600. **One orange primary button per screen**; everything else is ghost (white, hairline border) or ink.
- Inputs: 12px radius, 1px `line-strong`, focus border `ink` with a soft 2px ring. Cards: 16px radius, 1px `line`, no shadow at rest.
- Admin: 248px cream sidebar, active item is a solid ink pill with white text; top bar 64px. Tables: 44px rows, sticky header; on screens under 768px tables turn into stacked cards.
- Customer app: max width 480px centred, cream background, white cards, fixed bottom nav with Lucide-style inline SVG icons (no icon font).
- Status pills: Paid = green-soft/green, Verifying & Due = amber-soft/amber, Overdue = danger tint, Upcoming = cream/ink-muted, Bonus = ink.
- Every list has an empty state (one sentence + one action) and every form shows field-level errors.
- The billing slip and receipt keep the client's red branding (section 6), not the app theme.

## 8. Database (SQLite)

`admins`, `customers` (name, phone unique, email, address, city, pincode, password_hash nullable, email_reminders, created_at), `seasons`, `season_amounts`, `chits` (reg_no unique, customer_id, season_id, monthly_amount, months, start_month `YYYY-MM`, end_month, bonus_amount, status, remarks, deleted_at, created_at), `payments` (chit_id, months_count, amount, method `upi|cash|imported|other`, utr, screenshot_path, status `pending|approved|rejected`, reject_reason, reviewed_by, reviewed_at, created_by `customer|admin`, created_at), `settings` (key/value), `reminder_log`, `sessions`. Index phone, reg_no, chit status, payment status, created_at. Store money as integer rupees. Derive paid months as the sum of approved `months_count` (cap at `months`); don't store a duplicate counter.

## 9. Deliverables and checks

- Working app with seed data: one admin, one open season (Diwali 2027, Dec 2026 – Sep 2027, due day 5, amounts 300/400/500/750/1000/1500/2000/2500), three sample customers with fake names and numbers in different states (paid up, one pending verification, one overdue).
- A few focused tests with `node:test` for the money logic: months from join month, totals and bonus, paid/pending counts, overdue detection, registration number generation.
- Check memory: run the app, load each page, report RSS from `process.memoryUsage()`.
- Report what was built, how to run it locally (`npm install`, `npm run build:css`, `npm run dev`), and the Railway steps.

**Out of scope — do not build:** payment gateways, SMS/WhatsApp APIs or OTP login, gift-box / pick-your-own item cart, delivery tracking, push notifications, multi-language, a separate mobile app, analytics charts.
