// Shared queries used by customer and admin routes.
const { one, all, run, tx, settings } = require('./db');
const c = require('./chit');

const seasonById = (id) => one('SELECT * FROM seasons WHERE id = ? AND deleted_at IS NULL', id);
const openSeasons = () => all('SELECT * FROM seasons WHERE joining_open = 1 AND deleted_at IS NULL ORDER BY year, id');
const openSeason = () => one('SELECT * FROM seasons WHERE joining_open = 1 AND deleted_at IS NULL ORDER BY year DESC LIMIT 1');
// A season's plans, longest first, each with .amounts (array) and .months.
function seasonPlans(season) {
  return all('SELECT * FROM season_plans WHERE season_id = ? ORDER BY start_month', season.id).map((p) => ({ ...p, amounts: c.parseAmounts(p.amounts), months: c.planMonths(p, season) }));
}

// Keeps the season's last date to join (latest plan) and amount list (all plans) in step with its plans.
function syncSeasonFromPlans(seasonId) {
  const plans = all('SELECT join_until, amounts FROM season_plans WHERE season_id = ?', seasonId);
  run('UPDATE seasons SET join_until = ? WHERE id = ?', plans.map((p) => p.join_until).sort().pop() || null, seasonId);
  run('DELETE FROM season_amounts WHERE season_id = ?', seasonId);
  for (const a of c.parseAmounts(plans.map((p) => p.amounts).join(','))) run('INSERT INTO season_amounts (season_id, amount) VALUES (?, ?)', seasonId, a);
}

const seasonAmounts = (id) => all('SELECT amount FROM season_amounts WHERE season_id = ? ORDER BY amount', id).map((r) => r.amount);

// Months covered by approved and pending payments, per chit.
function paymentCounts(chitIds) {
  const map = new Map();
  if (chitIds && chitIds.length === 0) return map;
  const where = chitIds ? `WHERE chit_id IN (${chitIds.map(() => '?').join(',')})` : '';
  const rows = all(
    `SELECT chit_id,
       COALESCE(SUM(CASE WHEN status = 'approved' THEN months_count END), 0) AS approved,
       COALESCE(SUM(CASE WHEN status = 'pending' THEN months_count END), 0) AS pending
     FROM payments ${where} GROUP BY chit_id`,
    ...(chitIds || [])
  );
  for (const r of rows) map.set(r.chit_id, { approved: r.approved, pending: r.pending });
  return map;
}

// Adds .summary (and .season) to each chit row.
function withSummaries(chits) {
  const counts = paymentCounts(chits.length > 300 ? null : chits.map((x) => x.id));
  const seasons = new Map();
  for (const ch of chits) {
    if (!seasons.has(ch.season_id)) seasons.set(ch.season_id, seasonById(ch.season_id));
    ch.season = seasons.get(ch.season_id);
    ch.summary = c.summarize(ch, counts.get(ch.id) || { approved: 0, pending: 0 }, ch.season);
  }
  return chits;
}

const chitById = (id) => one('SELECT * FROM chits WHERE id = ? AND deleted_at IS NULL', id);
const chitByReg = (reg) => one('SELECT * FROM chits WHERE reg_no = ? AND deleted_at IS NULL', reg);
const customerChits = (customerId) =>
  withSummaries(all("SELECT * FROM chits WHERE customer_id = ? AND deleted_at IS NULL ORDER BY (status = 'active') DESC, id DESC", customerId));

// Registration numbers in use for a season year (deleted registrations free theirs).
const usedRegNos = (year) => all('SELECT reg_no FROM chits WHERE deleted_at IS NULL AND reg_no LIKE ?', `CHIT${year}%`).map((r) => r.reg_no);

function createChit({ customerId, season, amount, startMonth, months, remarks, joinedOn }) {
  return tx(() => {
    const regNo = c.nextRegNo(season.year, startMonth, usedRegNos(season.year), settings().reg_start);
    const m = months || c.monthsForJoin(season, startMonth);
    const r = run(
      `INSERT INTO chits (reg_no, customer_id, season_id, monthly_amount, months, start_month, end_month, bonus_amount, status, remarks, joined_on, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      regNo, customerId, season.id, amount, m, startMonth, c.addMonths(startMonth, m - 1), amount, remarks || null, joinedOn || c.today(), c.nowStamp()
    );
    return Number(r.lastInsertRowid);
  });
}

// Admin bell: kind is 'joined' or 'paid'. Also emails the shop's alert address when email is on.
function notify(kind, chitId, paymentId = null) {
  run('INSERT INTO notifications (kind, chit_id, payment_id, created_at) VALUES (?, ?, ?, ?)', kind, chitId, paymentId, c.nowStamp());
  emailShop(kind, chitId, paymentId).catch((e) => console.error('Alert email failed:', e.message));
}

async function emailShop(kind, chitId, paymentId) {
  const mail = require('./mail');
  const { inr, phoneFmt } = require('./view');
  const to = String(settings().alert_email || '').trim();
  if (!mail.enabled() || !to) return;
  const ch = one('SELECT ch.*, cu.name, cu.phone, cu.city FROM chits ch JOIN customers cu ON cu.id = ch.customer_id WHERE ch.id = ?', chitId);
  if (!ch) return;
  const base = (process.env.APP_URL || '').replace(/\/$/, '');
  const who = `${ch.name} (${phoneFmt(ch.phone)}${ch.city ? ', ' + ch.city : ''})`;
  if (kind === 'paid') {
    const p = one('SELECT * FROM payments WHERE id = ?', paymentId);
    if (!p) return;
    await mail.send(
      to,
      `Payment to check: ${inr(p.amount)} from ${ch.name}`,
      [`${who} uploaded a payment screenshot.`, `Amount: ${inr(p.amount)} for ${p.months_count} month${p.months_count === 1 ? '' : 's'}`, `Registration: ${ch.reg_no} (${inr(ch.monthly_amount)} a month)`, p.utr ? `UTR: ${p.utr}` : '', 'Open the admin panel to check and approve it.'].filter(Boolean),
      base ? { text: 'Check payment', url: `${base}/admin/verifications` } : null
    );
  } else {
    await mail.send(
      to,
      `New registration: ${ch.name}, ${inr(ch.monthly_amount)} a month`,
      [`${who} joined the Diwali Fund.`, `Plan: ${inr(ch.monthly_amount)} a month for ${ch.months} months`, `Registration: ${ch.reg_no}`],
      base ? { text: 'Open registration', url: `${base}/admin/registrations/${ch.id}` } : null
    );
  }
}

function notifications(admin) {
  const items = all(
    `SELECT n.*, cu.name, ch.monthly_amount, p.amount, p.status FROM notifications n
     JOIN chits ch ON ch.id = n.chit_id JOIN customers cu ON cu.id = ch.customer_id LEFT JOIN payments p ON p.id = n.payment_id
     WHERE ch.deleted_at IS NULL ORDER BY n.id DESC LIMIT 15`
  );
  const seen = admin.seen_notification;
  const unread = one('SELECT COUNT(*) AS n FROM notifications n JOIN chits ch ON ch.id = n.chit_id WHERE ch.deleted_at IS NULL AND n.id > ?', seen).n;
  return { items, seen, unread, last: items.length ? items[0].id : 0 };
}

// Marks a chit completed once all months are approved (and re-opens it if a payment is undone).
function syncChitStatus(chitId) {
  const ch = chitById(chitId);
  if (!ch || !['active', 'completed'].includes(ch.status)) return;
  const counts = paymentCounts([chitId]).get(chitId) || { approved: 0 };
  const status = counts.approved >= ch.months ? 'completed' : 'active';
  if (status !== ch.status) run('UPDATE chits SET status = ? WHERE id = ?', status, chitId);
}

const normalizePhone = (s) => String(s || '').replace(/\D/g, '').slice(-10);
const validPhone = (p) => /^[6-9]\d{9}$/.test(p);
const validEmail = (e) => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

module.exports = {
  seasonById,
  openSeason,
  openSeasons,
  seasonAmounts,
  seasonPlans,
  syncSeasonFromPlans,
  paymentCounts,
  withSummaries,
  chitById,
  chitByReg,
  customerChits,
  usedRegNos,
  createChit,
  notify,
  emailShop,
  notifications,
  syncChitStatus,
  normalizePhone,
  validPhone,
  validEmail,
};
