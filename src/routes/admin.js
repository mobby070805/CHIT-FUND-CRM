// Admin panel for the Chakra team.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { one, all, run, tx, settings, setSetting, DEFAULT_SETTINGS, DATA_DIR } = require('../db');
const c = require('../chit');
const data = require('../data');
const auth = require('../auth');
const mail = require('../mail');
const { upload, saveImage } = require('../uploads');
const { fillTpl, inr, fmtDate, waLink, phoneFmt, CANCELLED_REASON } = require('../view');

const router = express.Router();
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => (/^-?\d+$/.test(String(v ?? '').trim()) ? Number(v) : NaN);
const PAGE_SIZE = 25;

// ---------- Login ----------

router.get('/login', (req, res) => {
  if (req.admin) return res.redirect('/admin');
  res.page('admin/login', { title: 'Admin login', layout: 'layout_customer', next: auth.safeNext(req.query.next, '/admin'), email: '', error: null });
});

router.post('/login', async (req, res) => {
  const b = req.body || {};
  const email = str(b.email, 120).toLowerCase();
  const next = auth.safeNext(b.next, '/admin');
  const fail = (error) => res.status(400).page('admin/login', { title: 'Admin login', layout: 'layout_customer', next, email, error });
  if (auth.tooMany(`a:${req.ip}`, 10, 15 * 60e3)) return fail('Too many attempts. Please wait 15 minutes.');
  const a = one('SELECT * FROM admins WHERE email = ?', email);
  if (!a || !(await auth.checkPassword(String(b.password || ''), a.password_hash))) return fail('Email or password is wrong.');
  auth.startSession(res, 'admin', a.id);
  res.redirect(next.startsWith('/admin') ? next : '/admin');
});

router.post('/logout', (req, res) => {
  auth.endSession(req, res, 'admin');
  res.redirect('/admin/login');
});

// Everything below needs an admin.
router.use(auth.requireAdmin, (req, res, next) => {
  res.locals.layout = 'layout_admin';
  res.locals.pendingCount = one("SELECT COUNT(*) AS n FROM payments p JOIN chits ch ON ch.id = p.chit_id WHERE p.status = 'pending' AND ch.deleted_at IS NULL").n;
  res.locals.bell = data.notifications(req.admin);
  next();
});

// The bell in the header: app.js reloads it, and marks it seen when it is opened.
router.get('/notifications', (req, res) => res.page('partials/bell', { layout: false }));
router.post('/notifications/seen', (req, res) => {
  run('UPDATE admins SET seen_notification = MAX(seen_notification, ?) WHERE id = ?', int(req.body.id) || 0, req.admin.id);
  res.sendStatus(204);
});

// ---------- Helpers ----------

function receiptMessage(p, chit, cu, appUrl) {
  const s = chit.summary;
  return fillTpl(settings().wa_receipt, {
    name: cu.name, amount: inr(p.amount), reg_no: chit.reg_no, paid_months: s.paid, months: s.months,
    paid: inr(s.paidAmount), pending: inr(s.pendingAmount), link: `${appUrl}/receipts/${p.id}`,
  });
}

// Banner data for "send receipt on WhatsApp" after a payment is approved or recorded.
function sentBanner(req, appUrl) {
  const id = Number(req.query.sent);
  if (!id) return null;
  const p = one("SELECT * FROM payments WHERE id = ? AND status = 'approved'", id);
  const chit = p && data.chitById(p.chit_id);
  if (!chit) return null;
  data.withSummaries([chit]);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  return { p, chit, cu, wa: waLink(cu.phone, receiptMessage(p, chit, cu, appUrl)) };
}

async function emailReceipt(paymentId, appUrl) {
  if (!mail.enabled()) return;
  const p = one('SELECT * FROM payments WHERE id = ?', paymentId);
  const chit = data.chitById(p.chit_id);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  if (!cu.email) return;
  data.withSummaries([chit]);
  const s = chit.summary;
  await mail.send(
    cu.email,
    `Payment received: ${inr(p.amount)} for ${chit.reg_no}`,
    [`Hi ${cu.name},`, `We received your Diwali Fund payment of ${inr(p.amount)} for ${chit.reg_no}.`, `Paid ${s.paid} of ${s.months} months. Pending: ${inr(s.pendingAmount)}.`],
    { text: 'View receipt', url: `${appUrl}/receipts/${p.id}` }
  );
}

// ---------- Dashboard ----------

router.get('/', (req, res) => {
  const month = c.thisMonth();
  const active = data.withSummaries(all("SELECT * FROM chits WHERE status = 'active' AND deleted_at IS NULL"));
  const stats = {
    active: active.length,
    collected: one("SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE status = 'approved' AND method != 'imported' AND reviewed_at LIKE ?", `${month}%`).n,
    pending: res.locals.pendingCount,
    overdue: active.filter((x) => x.summary.overdue > 0).length,
    customers: one('SELECT COUNT(*) AS n FROM customers').n,
    joinedThisMonth: one('SELECT COUNT(*) AS n FROM chits WHERE deleted_at IS NULL AND joined_on LIKE ?', `${month}%`).n,
  };
  const recent = all(
    `SELECT p.*, ch.reg_no, ch.deleted_at, cu.name FROM payments p JOIN chits ch ON ch.id = p.chit_id JOIN customers cu ON cu.id = ch.customer_id
     WHERE p.method != 'imported' ORDER BY p.id DESC LIMIT 10`
  );
  res.page('admin/dashboard', { title: 'Dashboard', nav: 'dashboard', stats, recent, month });
});

// ---------- Verifications ----------

router.get('/verifications', (req, res) => {
  const rows = all(
    `SELECT p.*, ch.reg_no, ch.months, ch.monthly_amount, cu.name, cu.phone,
       (SELECT COUNT(*) FROM payments p2 WHERE p.utr IS NOT NULL AND p2.utr = p.utr AND p2.id != p.id AND p2.status != 'rejected') AS utr_dupes
     FROM payments p JOIN chits ch ON ch.id = p.chit_id JOIN customers cu ON cu.id = ch.customer_id
     WHERE p.status = 'pending' AND ch.deleted_at IS NULL ORDER BY p.id ASC LIMIT 200`
  );
  const recent = all(
    `SELECT p.*, ch.reg_no, ch.deleted_at, cu.name, a.name AS reviewer FROM payments p JOIN chits ch ON ch.id = p.chit_id JOIN customers cu ON cu.id = ch.customer_id
     LEFT JOIN admins a ON a.id = p.reviewed_by WHERE p.status IN ('approved', 'rejected') AND p.created_by = 'customer' ORDER BY p.reviewed_at DESC LIMIT 15`
  );
  res.page('admin/verifications', { title: 'Verifications', nav: 'verifications', rows, recent, sent: sentBanner(req, res.locals.appUrl) });
});

router.post('/payments/:id/approve', async (req, res) => {
  const p = one("SELECT * FROM payments WHERE id = ? AND status = 'pending'", Number(req.params.id));
  const chit = p && data.chitById(p.chit_id);
  if (!chit) {
    res.flash('error', 'That payment was already handled.');
    return res.redirect('/admin/verifications');
  }
  const approved = (data.paymentCounts([chit.id]).get(chit.id) || { approved: 0 }).approved;
  if (approved + p.months_count > chit.months) {
    res.flash('error', `This would pay more than ${chit.months} months for ${chit.reg_no}. Reject it or edit the registration first.`);
    return res.redirect('/admin/verifications');
  }
  run("UPDATE payments SET status = 'approved', reviewed_by = ?, reviewed_at = ? WHERE id = ?", req.admin.id, c.nowStamp(), p.id);
  data.syncChitStatus(chit.id);
  emailReceipt(p.id, res.locals.appUrl).catch(() => {});
  const back = auth.safeNext((req.body || {}).back, '/admin/verifications');
  res.redirect(`${back}${back.includes('?') ? '&' : '?'}sent=${p.id}`);
});

router.post('/payments/:id/reject', (req, res) => {
  const reason = str((req.body || {}).reason, 200);
  const back = auth.safeNext((req.body || {}).back, '/admin/verifications');
  if (!reason) {
    res.flash('error', 'Please give a reason so the customer knows what to fix.');
    return res.redirect(back);
  }
  const r = run("UPDATE payments SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ? AND status = 'pending'", reason, req.admin.id, c.nowStamp(), Number(req.params.id));
  res.flash(r.changes ? 'ok' : 'error', r.changes ? 'Payment rejected. The customer will see your reason.' : 'That payment was already handled.');
  res.redirect(back);
});

// Undo an approval made by mistake.
router.post('/payments/:id/undo', (req, res) => {
  const p = one("SELECT * FROM payments WHERE id = ? AND status = 'approved'", Number(req.params.id));
  if (p) {
    run("UPDATE payments SET status = 'rejected', reject_reason = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", CANCELLED_REASON, req.admin.id, c.nowStamp(), p.id);
    data.syncChitStatus(p.chit_id);
    res.flash('ok', 'Payment cancelled. The months are unpaid again.');
  }
  res.redirect(auth.safeNext((req.body || {}).back, '/admin'));
});

// ---------- Registrations ----------

function regFilters(q) {
  const f = { year: str(q.year, 4), month: str(q.month, 2), date: str(q.date, 10), status: str(q.status, 12), q: str(q.q, 80) };
  const where = ['ch.deleted_at IS NULL'];
  const params = [];
  if (/^\d{4}$/.test(f.year)) (where.push('substr(ch.joined_on, 1, 4) = ?'), params.push(f.year));
  if (/^\d{2}$/.test(f.month)) (where.push('substr(ch.joined_on, 6, 2) = ?'), params.push(f.month));
  if (c.isDate(f.date)) (where.push('ch.joined_on = ?'), params.push(f.date));
  if (['active', 'completed', 'delivered', 'cancelled'].includes(f.status)) (where.push('ch.status = ?'), params.push(f.status));
  if (f.q) {
    const like = `%${f.q.replace(/[%_]/g, '')}%`;
    where.push('(cu.name LIKE ? OR ch.reg_no LIKE ? OR cu.phone LIKE ? OR cu.email LIKE ?)');
    const digits = f.q.replace(/\D/g, '');
    params.push(like, like, digits ? `%${digits}%` : like, like);
  }
  return { f, where: where.join(' AND '), params };
}

const csvCell = (v) => {
  const s = String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&"); // stops spreadsheets running customer text as a formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
function sendCsv(res, filename, head, lines) {
  res.set('Content-Type', 'text/csv; charset=utf-8');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('\ufeff' + [head.join(','), ...lines].join('\r\n'));
}

const REG_SELECT = `SELECT ch.*, cu.name, cu.phone, cu.email, cu.address, cu.city, cu.pincode FROM chits ch JOIN customers cu ON cu.id = ch.customer_id`;

router.get('/registrations', (req, res) => {
  const { f, where, params } = regFilters(req.query);
  const total = one(`SELECT COUNT(*) AS n FROM chits ch JOIN customers cu ON cu.id = ch.customer_id WHERE ${where}`, ...params).n;

  if (req.query.format === 'csv') {
    const rows = data.withSummaries(all(`${REG_SELECT} WHERE ${where} ORDER BY ch.id DESC`, ...params));
    const head = ['Registration No', 'Name', 'Email', 'Phone', 'Address', 'City', 'Pincode', 'Scheme', 'Months', 'Start', 'End', 'Paid Months', 'Paid Amount', 'Bonus', 'Total', 'Status', 'Joined On', 'Remarks'];
    const lines = rows.map((r) =>
      [r.reg_no, r.name, r.email, r.phone, r.address, r.city, r.pincode, r.monthly_amount, r.months, c.shortLabel(r.start_month), c.shortLabel(r.end_month),
        `${r.summary.paid}/${r.months}`, r.summary.paidAmount, r.bonus_amount, r.summary.total, r.status, r.joined_on, r.remarks].map(csvCell).join(',')
    );
    return sendCsv(res, `registrations-${c.today()}.csv`, head, lines);
  }

  const page = Math.max(1, int(req.query.page) || 1);
  const rows = data.withSummaries(all(`${REG_SELECT} WHERE ${where} ORDER BY ch.id DESC LIMIT ? OFFSET ?`, ...params, PAGE_SIZE, (page - 1) * PAGE_SIZE));
  const years = all('SELECT DISTINCT substr(joined_on, 1, 4) AS y FROM chits WHERE deleted_at IS NULL ORDER BY y DESC').map((r) => r.y);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
  res.page('admin/registrations', { title: 'Registrations', nav: 'registrations', rows, f, total, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), years, qs });
});

function regFormDefaults() {
  const season = data.openSeason() || one('SELECT * FROM seasons WHERE deleted_at IS NULL ORDER BY year DESC LIMIT 1');
  const start = c.thisMonth();
  return {
    season_id: season ? season.id : '',
    amount: '',
    start_month: start,
    months: season ? Math.max(1, c.monthsForJoin(season, start)) : 10,
    joined_on: c.today(),
    remarks: settings().slip_remarks,
    status: 'active',
  };
}

function regFormContext(extra) {
  const seasons = all('SELECT * FROM seasons WHERE deleted_at IS NULL ORDER BY year DESC');
  const amounts = {};
  for (const s of seasons) amounts[s.id] = data.seasonAmounts(s.id);
  return { seasons, amounts, ...extra };
}

// Validates the registration form. Returns { values, errors }.
function readRegForm(b, existingChit) {
  const v = {
    name: str(b.name, 80),
    phone: data.normalizePhone(b.phone),
    email: str(b.email, 120).toLowerCase(),
    address: str(b.address, 300),
    city: str(b.city, 60),
    pincode: str(b.pincode, 6),
    season_id: int(b.season_id),
    amount: int(b.amount),
    start_month: str(b.start_month, 7),
    months: int(b.months),
    joined_on: str(b.joined_on, 10),
    remarks: str(b.remarks, 300),
    status: str(b.status, 12) || 'active',
  };
  const e = {};
  if (v.name.length < 2) e.name = 'Enter the name.';
  if (!/^\d{9,10}$/.test(v.phone)) e.phone = 'Enter a 10-digit mobile number.';
  if (!data.validEmail(v.email)) e.email = 'Email looks wrong.';
  const season = data.seasonById(v.season_id);
  if (!season) e.season_id = 'Choose a season.';
  if (!(v.amount > 0)) e.amount = 'Enter the monthly amount.';
  if (!c.isMonth(v.start_month)) e.start_month = 'Choose the start month.';
  if (!(v.months >= 1 && v.months <= 24)) e.months = 'Months must be 1 to 24.';
  if (!c.isDate(v.joined_on)) e.joined_on = 'Enter the joining date.';
  if (!['active', 'completed', 'delivered', 'cancelled'].includes(v.status)) v.status = 'active';
  if (existingChit && !e.months) {
    const paid = (data.paymentCounts([existingChit.id]).get(existingChit.id) || { approved: 0 }).approved;
    if (v.months < paid) e.months = `${paid} months are already paid; months cannot be less than that.`;
  }
  return { v, e, season };
}

router.get('/registrations/new', (req, res) => {
  res.page('admin/reg_form', regFormContext({ title: 'New registration', nav: 'registrations', mode: 'new', v: { ...regFormDefaults(), phone: str(req.query.phone, 14) }, e: {} }));
});

router.post('/registrations/new', (req, res) => {
  const { v, e, season } = readRegForm(req.body || {});
  const existing = /^\d{9,10}$/.test(v.phone) ? one('SELECT * FROM customers WHERE phone = ?', v.phone) : null;
  if (Object.keys(e).length) return res.status(400).page('admin/reg_form', regFormContext({ title: 'New registration', nav: 'registrations', mode: 'new', v, e }));
  let customerId;
  if (existing) {
    customerId = existing.id;
  } else {
    customerId = Number(
      run('INSERT INTO customers (name, phone, email, address, city, pincode, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        v.name, v.phone, v.email || null, v.address || null, v.city || null, v.pincode || null, c.nowStamp()).lastInsertRowid
    );
  }
  const chitId = data.createChit({ customerId, season, amount: v.amount, startMonth: v.start_month, months: v.months, remarks: v.remarks, joinedOn: v.joined_on });
  const ch = data.chitById(chitId);
  res.flash('ok', `Created ${ch.reg_no}${existing ? ` for existing customer ${existing.name}` : ''}.`);
  res.redirect(`/admin/registrations/${chitId}`);
});

router.get('/registrations/:id', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.status(404).page('error', { title: 'Not found', message: 'Registration not found.' });
  data.withSummaries([chit]);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  const payments = all('SELECT p.*, a.name AS reviewer FROM payments p LEFT JOIN admins a ON a.id = p.reviewed_by WHERE p.chit_id = ? ORDER BY p.id DESC', chit.id);
  const others = all('SELECT id, reg_no, monthly_amount, months, status FROM chits WHERE customer_id = ? AND id != ? AND deleted_at IS NULL ORDER BY id DESC', cu.id, chit.id);
  const appUrl = res.locals.appUrl;
  const slipWa = waLink(cu.phone, fillTpl(settings().wa_slip, { name: cu.name, reg_no: chit.reg_no, link: `${appUrl}/slip/${chit.reg_no}` }));
  const reminders = all('SELECT r.*, a.name AS admin_name FROM reminders r LEFT JOIN admins a ON a.id = r.admin_id WHERE r.chit_id = ? ORDER BY r.id DESC LIMIT 5', chit.id);
  const deliveryWa = chit.delivery_stage ? waLink(cu.phone, deliveryMessage(chit, cu, appUrl)) : null;
  res.page('admin/registration', { title: chit.reg_no, nav: 'registrations', chit, cu, s: chit.summary, payments, others, slipWa, reminders, deliveryWa, sent: sentBanner(req, appUrl) });
});

router.get('/registrations/:id/edit', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.redirect('/admin/registrations');
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  const v = { ...cu, ...chit, amount: chit.monthly_amount };
  res.page('admin/reg_form', regFormContext({ title: `Edit ${chit.reg_no}`, nav: 'registrations', mode: 'edit', chit, v, e: {} }));
});

router.post('/registrations/:id/edit', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.redirect('/admin/registrations');
  const { v, e } = readRegForm(req.body || {}, chit);
  const clash = one('SELECT id FROM customers WHERE phone = ? AND id != ?', v.phone, chit.customer_id);
  if (clash) e.phone = 'Another customer already uses this number.';
  if (Object.keys(e).length) return res.status(400).page('admin/reg_form', regFormContext({ title: `Edit ${chit.reg_no}`, nav: 'registrations', mode: 'edit', chit, v, e }));
  tx(() => {
    run('UPDATE customers SET name = ?, phone = ?, email = ?, address = ?, city = ?, pincode = ? WHERE id = ?',
      v.name, v.phone, v.email || null, v.address || null, v.city || null, v.pincode || null, chit.customer_id);
    run(
      `UPDATE chits SET season_id = ?, monthly_amount = ?, bonus_amount = ?, months = ?, start_month = ?, end_month = ?, joined_on = ?, remarks = ?, status = ? WHERE id = ?`,
      v.season_id, v.amount, v.amount, v.months, v.start_month, c.addMonths(v.start_month, v.months - 1), v.joined_on, v.remarks || null, v.status, chit.id
    );
  });
  data.syncChitStatus(chit.id);
  res.flash('ok', 'Registration saved.');
  res.redirect(`/admin/registrations/${chit.id}`);
});

router.post('/registrations/:id/status', (req, res) => {
  const status = str((req.body || {}).status, 12);
  const id = Number(req.params.id);
  if (['active', 'completed', 'delivered', 'cancelled'].includes(status)) {
    run('UPDATE chits SET status = ? WHERE id = ? AND deleted_at IS NULL', status, id);
    if (status === 'delivered') run("UPDATE chits SET delivery_stage = 'delivered', delivery_at = COALESCE(delivery_at, ?) WHERE id = ?", c.nowStamp(), id);
    else run("UPDATE chits SET delivery_stage = 'shipped' WHERE id = ? AND delivery_stage = 'delivered'", id);
  }
  res.flash('ok', 'Status updated.');
  res.redirect(`/admin/registrations/${Number(req.params.id)}`);
});

router.post('/registrations/:id/delete', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  // The number is freed for the next registration (reg_no must stay unique, so the old row is renamed).
  if (chit) run("UPDATE chits SET deleted_at = ?, reg_no = reg_no || '-deleted-' || id WHERE id = ?", c.nowStamp(), chit.id);
  res.flash('ok', chit ? `${chit.reg_no} deleted.` : 'Already deleted.');
  res.redirect(auth.safeNext((req.body || {}).back, '/admin/registrations'));
});

router.post('/registrations/:id/payments', upload.single('screenshot'), auth.checkCsrf, (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.redirect('/admin/registrations');
  const b = req.body || {};
  const counts = data.paymentCounts([chit.id]).get(chit.id) || { approved: 0, pending: 0 };
  const left = chit.months - counts.approved - counts.pending;
  const n = int(b.months);
  const back = `/admin/registrations/${chit.id}`;
  if (!(n >= 1 && n <= left)) {
    res.flash('error', left > 0 ? `You can record 1 to ${left} months.` : 'No unpaid months left (check pending verifications).');
    return res.redirect(back);
  }
  let shot = null;
  if (req.file) {
    shot = saveImage(req.file);
    if (!shot) {
      res.flash('error', 'The screenshot must be a JPG, PNG or WebP image.');
      return res.redirect(back);
    }
  }
  const method = ['cash', 'upi', 'other'].includes(b.method) ? b.method : 'cash';
  const now = c.nowStamp();
  const amount = int(b.amount) > 0 ? int(b.amount) : n * chit.monthly_amount;
  const r = run(
    `INSERT INTO payments (chit_id, months_count, amount, method, utr, note, screenshot_path, status, reviewed_by, reviewed_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, 'admin', ?)`,
    chit.id, n, amount, method, str(b.utr, 40).replace(/[^A-Za-z0-9]/g, '') || null, str(b.note, 200) || null, shot, req.admin.id, now, now
  );
  data.syncChitStatus(chit.id);
  emailReceipt(Number(r.lastInsertRowid), res.locals.appUrl).catch(() => {});
  res.redirect(`${back}?sent=${r.lastInsertRowid}`);
});

router.post('/customers/:id/reset-password', async (req, res) => {
  const cu = one('SELECT * FROM customers WHERE id = ?', Number(req.params.id));
  if (!cu) return res.redirect('/admin/registrations');
  const back = auth.safeNext((req.body || {}).back, '/admin/registrations');
  // The admin may type a password; otherwise a random one is made.
  const typed = String((req.body || {}).password || '').trim();
  if (typed && typed.length < 6) {
    res.flash('error', 'The password needs at least 6 characters.');
    return res.redirect(back);
  }
  const pw = typed || auth.tempPassword();
  run('UPDATE customers SET password_hash = ? WHERE id = ?', await auth.hashPassword(pw), cu.id);
  auth.endAllSessions('customer', cu.id);
  const msg = fillTpl(settings().wa_password, { name: cu.name, phone: cu.phone, password: pw, link: `${res.locals.appUrl}/login` });
  res.page('admin/temp_password', { title: 'Temporary password', nav: 'registrations', who: cu.name, detail: phoneFmt(cu.phone), pw, wa: waLink(cu.phone, msg), back });
});

// ---------- Overdue ----------

router.get('/overdue', (req, res) => {
  const rows = data
    .withSummaries(all(`${REG_SELECT} WHERE ch.status = 'active' AND ch.deleted_at IS NULL`))
    .filter((r) => r.summary.overdue > 0)
    .sort((a, b) => b.summary.overdue - a.summary.overdue || a.reg_no.localeCompare(b.reg_no));
  const last = new Map(all("SELECT chit_id, MAX(COALESCE(reviewed_at, created_at)) AS at FROM payments WHERE status = 'approved' GROUP BY chit_id").map((r) => [r.chit_id, r.at]));
  for (const r of rows) r.wa = waLink(r.phone, reminderMessage(r, r, res.locals.appUrl).msg);
  res.page('admin/overdue', { title: 'Overdue', nav: 'overdue', rows, last, total: rows.reduce((t, r) => t + r.summary.overdueAmount, 0) });
});

// The WhatsApp reminder for a chit (with .summary). cu needs name.
function reminderMessage(chit, cu, appUrl) {
  const s = chit.summary;
  const n = s.next || { index: 1, month: chit.start_month, due: chit.joined_on, amount: chit.monthly_amount };
  const msg = fillTpl(settings().wa_reminder, {
    name: cu.name, amount: inr(s.overdue > 1 ? s.overdueAmount : n.amount), month_no: n.index, months: s.months, month: c.longLabel(n.month),
    due: fmtDate(n.due), paid: inr(s.paidAmount), pending: inr(s.pendingAmount), reg_no: chit.reg_no, overdue_months: s.overdue,
    link: `${appUrl}/pay?chit=${chit.id}`,
  });
  return { msg, month: n.month };
}

// The Remind button is a plain WhatsApp link; the page calls this in the background to log it.
router.post('/overdue/:id/remind', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.redirect('/admin/overdue');
  data.withSummaries([chit]);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  const { msg, month } = reminderMessage(chit, cu, res.locals.appUrl);
  const now = c.nowStamp();
  run('UPDATE chits SET reminded_at = ? WHERE id = ?', now, chit.id);
  run("INSERT INTO reminders (chit_id, channel, kind, month, admin_id, sent_at) VALUES (?, 'whatsapp', 'manual', ?, ?, ?)", chit.id, month, req.admin.id, now);
  if (req.get('x-requested-with') === 'fetch') return res.sendStatus(204);
  res.redirect(waLink(cu.phone, msg));
});

// ---------- Delivery / dispatch ----------

const STAGES = ['packed', 'shipped', 'delivered'];
const STAGE_TEXT = { packed: 'packed and ready', shipped: 'on the way', delivered: 'delivered' };
const stageOf = (r) => (r.status === 'delivered' ? 'delivered' : r.delivery_stage || 'ready');

function deliveryMessage(chit, cu, appUrl) {
  return fillTpl(settings().wa_delivery, {
    name: cu.name, reg_no: chit.reg_no, stage: STAGE_TEXT[chit.delivery_stage] || chit.delivery_stage,
    note: chit.delivery_note ? `${chit.delivery_note.replace(/[.\s]+$/, '')}.` : '', link: `${appUrl}/`,
  }).replace(/\s+/g, ' ').trim();
}

router.post('/registrations/:id/delivery', (req, res) => {
  const chit = data.chitById(Number(req.params.id));
  if (!chit) return res.redirect('/admin/dispatch');
  const b = req.body || {};
  const stage = STAGES.includes(b.stage) ? b.stage : null;
  const note = str(b.note, 200) || null;
  const back = auth.safeNext(b.back, `/admin/registrations/${chit.id}`);
  data.withSummaries([chit]);
  if (stage && !chit.summary.complete && chit.status !== 'delivered') {
    res.flash('error', `${chit.reg_no} is not fully paid yet (${chit.summary.paid} of ${chit.months} months).`);
    return res.redirect(back);
  }
  tx(() => {
    run('UPDATE chits SET delivery_stage = ?, delivery_note = ?, delivery_at = ? WHERE id = ?', stage, note, stage ? c.nowStamp() : null, chit.id);
    if (stage === 'delivered') run("UPDATE chits SET status = 'delivered' WHERE id = ?", chit.id);
    else if (chit.status === 'delivered') run("UPDATE chits SET status = 'completed' WHERE id = ?", chit.id);
  });
  res.flash('ok', stage ? `${chit.reg_no} marked ${stage}.` : `${chit.reg_no} delivery reset.`);
  res.redirect(back);
});

router.get('/dispatch', (req, res) => {
  const tab = ['ready', 'packed', 'shipped', 'delivered'].includes(req.query.tab) ? req.query.tab : 'ready';
  const rows = data
    .withSummaries(all(`${REG_SELECT} WHERE ch.deleted_at IS NULL AND ch.status IN ('active', 'completed', 'delivered') ORDER BY cu.pincode, cu.city, ch.reg_no`))
    .filter((r) => r.status === 'delivered' || r.summary.complete);
  const counts = { ready: 0, packed: 0, shipped: 0, delivered: 0 };
  for (const r of rows) counts[stageOf(r)]++;
  const list = rows.filter((r) => stageOf(r) === tab);

  if (req.query.format === 'csv') {
    const head = ['Registration No', 'Name', 'Phone', 'Address', 'City', 'Pincode', 'Scheme', 'Months', 'Paid', 'Bonus', 'Total value', 'Stage', 'Note'];
    const lines = list.map((r) =>
      [r.reg_no, r.name, r.phone, r.address, r.city, r.pincode, r.monthly_amount, r.months, r.summary.paidAmount, r.bonus_amount, r.summary.total, stageOf(r), r.delivery_note]
        .map(csvCell).join(',')
    );
    return sendCsv(res, `dispatch-${tab}-${c.today()}.csv`, head, lines);
  }
  const stillPaying = one("SELECT COUNT(*) AS n FROM chits WHERE status = 'active' AND deleted_at IS NULL").n - rows.filter((r) => r.status === 'active').length;
  const appUrl = res.locals.appUrl;
  for (const r of list) r.wa = r.delivery_stage ? waLink(r.phone, deliveryMessage(r, r, appUrl)) : null;
  res.page('admin/dispatch', { title: 'Dispatch', nav: 'dispatch', tab, list, counts, stillPaying, value: list.reduce((t, r) => t + r.summary.total, 0) });
});

// ---------- Collections ----------

router.get('/collections', (req, res) => {
  const today = c.today();
  const month = c.thisMonth();
  const presets = {
    today: [today, today],
    month: [`${month}-01`, today],
    last: [`${c.addMonths(month, -1)}-01`, c.addDays(`${month}-01`, -1)],
  };
  let from = c.isDate(req.query.from) ? req.query.from : null;
  let to = c.isDate(req.query.to) ? req.query.to : null;
  const preset = presets[req.query.range] ? req.query.range : !from && !to ? 'month' : '';
  if (preset) [from, to] = presets[preset];
  from = from || to;
  to = to || from;
  if (from > to) [from, to] = [to, from];
  const method = ['upi', 'cash', 'other'].includes(req.query.method) ? req.query.method : '';

  const where = `p.status = 'approved' AND p.method != 'imported' AND substr(p.reviewed_at, 1, 10) BETWEEN ? AND ?${method ? ' AND p.method = ?' : ''}`;
  const params = [from, to, ...(method ? [method] : [])];
  const select = `SELECT p.*, ch.reg_no, ch.deleted_at, cu.name, cu.phone, a.name AS reviewer FROM payments p JOIN chits ch ON ch.id = p.chit_id
    JOIN customers cu ON cu.id = ch.customer_id LEFT JOIN admins a ON a.id = p.reviewed_by WHERE ${where} ORDER BY p.reviewed_at DESC, p.id DESC`;

  if (req.query.format === 'csv') {
    const head = ['Date', 'Time', 'Registration No', 'Name', 'Phone', 'Months', 'Amount', 'Method', 'UTR', 'Note', 'Approved by'];
    const lines = all(select, ...params).map((p) =>
      [p.reviewed_at.slice(0, 10), p.reviewed_at.slice(11, 16), p.reg_no, p.name, p.phone, p.months_count, p.amount, p.method.toUpperCase(), p.utr, p.note, p.reviewer]
        .map(csvCell).join(',')
    );
    return sendCsv(res, `collections-${from}-to-${to}.csv`, head, lines);
  }

  const daily = all(
    `SELECT substr(p.reviewed_at, 1, 10) AS day, COUNT(*) AS n, SUM(p.amount) AS total,
       SUM(CASE WHEN p.method = 'upi' THEN p.amount ELSE 0 END) AS upi,
       SUM(CASE WHEN p.method = 'cash' THEN p.amount ELSE 0 END) AS cash,
       SUM(CASE WHEN p.method = 'other' THEN p.amount ELSE 0 END) AS other
     FROM payments p WHERE ${where} GROUP BY day ORDER BY day DESC`,
    ...params
  );
  const sum = (k) => daily.reduce((t, d) => t + d[k], 0);
  const totals = { amount: sum('total'), count: sum('n'), upi: sum('upi'), cash: sum('cash'), other: sum('other') };
  const rows = all(`${select} LIMIT 300`, ...params);
  const qs = new URLSearchParams({ from, to, ...(method ? { method } : {}) }).toString();
  res.page('admin/collections', { title: 'Collections', nav: 'collections', from, to, preset, method, daily, totals, rows, qs });
});

// ---------- Reminder log ----------

router.get('/reminders', (req, res) => {
  const channel = ['email', 'whatsapp'].includes(req.query.channel) ? req.query.channel : '';
  const rows = all(
    `SELECT r.*, ch.reg_no, ch.deleted_at, cu.name, cu.phone, cu.email, a.name AS admin_name FROM reminders r JOIN chits ch ON ch.id = r.chit_id
     JOIN customers cu ON cu.id = ch.customer_id LEFT JOIN admins a ON a.id = r.admin_id
     ${channel ? 'WHERE r.channel = ?' : ''} ORDER BY r.id DESC LIMIT 300`,
    ...(channel ? [channel] : [])
  );
  const stats = one(
    `SELECT COUNT(*) AS total, COALESCE(SUM(channel = 'email' AND ok = 1), 0) AS email, COALESCE(SUM(channel = 'whatsapp'), 0) AS wa, COALESCE(SUM(ok = 0), 0) AS failed
     FROM reminders WHERE substr(sent_at, 1, 10) >= ?`,
    c.addDays(c.today(), -6)
  );
  res.page('admin/reminders', { title: 'Reminder log', nav: 'reminders', rows, channel, stats, smtp: mail.enabled() });
});

// ---------- Seasons ----------

router.get('/seasons', (req, res) => {
  const seasons = all(
    `SELECT s.*, (SELECT COUNT(*) FROM chits ch WHERE ch.season_id = s.id AND ch.deleted_at IS NULL) AS chits FROM seasons s WHERE s.deleted_at IS NULL ORDER BY year DESC`
  ).map((s) => {
    const plans = data.seasonPlans(s).map((p) => ({ ...p, open: Boolean(s.joining_open) && c.planOpen(p) }));
    return { ...s, plans, open: plans.some((p) => p.open) };
  });
  res.page('admin/seasons', { title: 'Seasons & plans', nav: 'seasons', seasons });
});

// One empty row is always added at the end, to add a plan.
const BLANK_PLAN = { id: '', start_month: '', join_until: '', amounts: '' };

function seasonForm(req, res, season, v, e) {
  const plans = [...v.plans.filter((p) => !p.blank), BLANK_PLAN].map((p) => ({
    ...p,
    months: c.isMonth(p.start_month) && c.isMonth(v.end_month) && p.start_month <= v.end_month ? c.monthCount(p.start_month, v.end_month) : null,
  }));
  res.page('admin/season_form', { title: season ? `Edit ${season.name}` : 'New season', nav: 'seasons', season, v: { ...v, plans }, e });
}

router.get('/seasons/new', (req, res) => {
  const y = Number(c.today().slice(0, 4)) + 1;
  const amounts = '300, 500, 750, 1000, 1500, 2000, 2500';
  seasonForm(req, res, null, {
    name: `Diwali ${y}`, year: y, end_month: `${y}-09`, due_day: 5, grace_days: 0, joining_open: 1, terms: '', missed_text: '',
    plans: [
      { id: '', start_month: `${y - 1}-12`, join_until: `${y - 1}-12-31`, amounts },
      { id: '', start_month: `${y}-01`, join_until: `${y}-01-31`, amounts },
    ],
  }, {});
});

router.get('/seasons/:id', (req, res) => {
  const s = data.seasonById(Number(req.params.id));
  if (!s) return res.redirect('/admin/seasons');
  seasonForm(req, res, s, { ...s, plans: data.seasonPlans(s).map((p) => ({ ...p, amounts: p.amounts.join(', ') })) }, {});
});

// Only a season without registrations can be deleted, so no customer loses their plan.
router.post('/seasons/:id/delete', (req, res) => {
  const season = data.seasonById(Number(req.params.id));
  if (!season) {
    res.flash('error', 'This season was already deleted.');
    return res.redirect('/admin/seasons');
  }
  const n = one('SELECT COUNT(*) AS n FROM chits WHERE season_id = ? AND deleted_at IS NULL', season.id).n;
  if (n) res.flash('error', `${season.name} has ${n} registration${n === 1 ? '' : 's'}, so it cannot be deleted. To stop new customers joining, turn off "Open for joining".`);
  else {
    run('UPDATE seasons SET deleted_at = ?, joining_open = 0 WHERE id = ?', c.nowStamp(), season.id);
    res.flash('ok', `${season.name} deleted.`);
  }
  res.redirect('/admin/seasons');
});

router.post('/seasons/:id', (req, res) => {
  const isNew = req.params.id === 'new';
  const season = isNew ? null : data.seasonById(Number(req.params.id));
  if (!isNew && !season) return res.redirect('/admin/seasons');
  const b = req.body || {};
  const v = {
    name: str(b.name, 60), year: int(b.year), end_month: str(b.end_month, 7), due_day: int(b.due_day), grace_days: int(b.grace_days) || 0,
    joining_open: b.joining_open ? 1 : 0, terms: str(b.terms, 5000), missed_text: str(b.missed_text, 2000), plans: [],
  };
  const ownIds = new Set(season ? all('SELECT id FROM season_plans WHERE season_id = ?', season.id).map((r) => r.id) : []);
  for (let i = 0; i < Math.min(int(b.plan_count) || 0, 12); i++) {
    const p = { id: ownIds.has(int(b[`p${i}_id`])) ? int(b[`p${i}_id`]) : '', start_month: str(b[`p${i}_start`], 7), join_until: str(b[`p${i}_join`], 10), amounts: str(b[`p${i}_amounts`], 300), remove: Boolean(b[`p${i}_remove`]) };
    p.blank = !p.id && !p.start_month && !p.join_until && !p.amounts;
    v.plans.push(p);
  }
  const e = {};
  if (!v.name) e.name = 'Enter a name.';
  if (!(v.year >= 2020 && v.year <= 2100)) e.year = 'Enter the Diwali year.';
  if (!c.isMonth(v.end_month)) e.end_month = 'Choose the last installment month.';
  if (!(v.due_day >= 1 && v.due_day <= 28)) e.due_day = 'Due day must be 1 to 28.';
  if (!(v.grace_days >= 0 && v.grace_days <= 30)) e.grace_days = 'Grace days must be 0 to 30.';
  const kept = v.plans.filter((p) => !p.blank && !p.remove);
  const starts = new Set();
  v.plans.forEach((p, i) => {
    if (p.blank || p.remove) return;
    let msg = '';
    if (!c.isMonth(p.start_month)) msg = 'Choose the first installment month.';
    else if (c.isMonth(v.end_month) && p.start_month > v.end_month) msg = 'The first installment must be on or before the last installment month.';
    else if (starts.has(p.start_month)) msg = 'Another plan already starts in this month.';
    else if (!c.isDate(p.join_until)) msg = 'Choose the last date to join.';
    else if (c.isMonth(v.end_month) && p.join_until.slice(0, 7) > v.end_month) msg = 'The last date to join must be on or before the last installment month.';
    else if (!c.parseAmounts(p.amounts).length) msg = 'Enter at least one monthly amount.';
    starts.add(p.start_month);
    if (msg) e[`p${i}`] = msg;
  });
  if (!kept.length) e.plans = 'Add at least one plan.';
  if (Object.keys(e).length) return seasonForm(req, res, season, v, e);
  const id = tx(() => {
    let sid;
    if (isNew) {
      sid = Number(run(
        'INSERT INTO seasons (name, year, end_month, due_day, grace_days, joining_open, terms, missed_text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        v.name, v.year, v.end_month, v.due_day, v.grace_days, v.joining_open, v.terms || null, v.missed_text || null, c.nowStamp()
      ).lastInsertRowid);
    } else {
      sid = season.id;
      run('UPDATE seasons SET name = ?, year = ?, end_month = ?, due_day = ?, grace_days = ?, joining_open = ?, terms = ?, missed_text = ? WHERE id = ?',
        v.name, v.year, v.end_month, v.due_day, v.grace_days, v.joining_open, v.terms || null, v.missed_text || null, sid);
    }
    // Removed plans first, so a kept plan can take over a removed plan's start month.
    for (const p of v.plans) if (p.id && p.remove) run('DELETE FROM season_plans WHERE id = ? AND season_id = ?', p.id, sid);
    // Park kept plans on a placeholder month first, so two plans can swap start months.
    for (const p of kept) if (p.id) run("UPDATE season_plans SET start_month = 'moving-' || id WHERE id = ?", p.id);
    for (const p of kept) {
      const amounts = c.parseAmounts(p.amounts).join(',');
      if (p.id) run('UPDATE season_plans SET start_month = ?, join_until = ?, amounts = ? WHERE id = ? AND season_id = ?', p.start_month, p.join_until, amounts, p.id, sid);
      else run('INSERT INTO season_plans (season_id, start_month, join_until, amounts, created_at) VALUES (?, ?, ?, ?, ?)', sid, p.start_month, p.join_until, amounts, c.nowStamp());
    }
    data.syncSeasonFromPlans(sid);
    return sid;
  });
  res.flash('ok', `${v.name} saved.`);
  res.redirect(`/admin/seasons/${id}`);
});

// ---------- Settings & admins ----------

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS).filter((k) => !k.endsWith('_path'));

router.get('/settings', (req, res) => {
  const admins = all("SELECT id, name, email, created_at FROM admins WHERE password_hash != '' ORDER BY id");
  res.page('admin/settings', { title: 'Settings', nav: 'settings', admins, smtp: mail.enabled() });
});

router.post('/settings', upload.fields([{ name: 'qr', maxCount: 1 }, { name: 'logo', maxCount: 1 }, { name: 'mark', maxCount: 1 }, { name: 'side', maxCount: 1 }]), auth.checkCsrf, (req, res) => {
  const b = req.body || {};
  for (const k of SETTING_KEYS) if (b[k] !== undefined) setSetting(k, str(b[k], 2000));
  if (b.whatsapp !== undefined) setSetting('whatsapp', String(b.whatsapp).replace(/\D/g, ''));
  for (const [field, key] of [['qr', 'qr_path'], ['logo', 'logo_path'], ['mark', 'mark_path'], ['side', 'side_path']]) {
    const file = req.files && req.files[field] && req.files[field][0];
    if (file) {
      const p = saveImage(file);
      if (!p) {
        res.flash('error', `The ${{ qr: 'QR code', logo: 'logo', mark: 'small icon', side: 'picture beside the logo' }[field]} must be a JPG, PNG or WebP image.`);
        return res.redirect('/admin/settings');
      }
      setSetting(key, p);
    }
    if (b[`remove_${field}`]) setSetting(key, '');
  }
  res.flash('ok', 'Settings saved.');
  res.redirect('/admin/settings');
});

router.post('/admins', async (req, res) => {
  const b = req.body || {};
  const email = str(b.email, 120).toLowerCase();
  if (!str(b.name) || !data.validEmail(email) || !email || String(b.password || '').length < 8) {
    res.flash('error', 'Enter a name, a valid email and a password of at least 8 characters.');
  } else if (one('SELECT id FROM admins WHERE email = ?', email)) {
    res.flash('error', 'An admin with this email already exists.');
  } else {
    run('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)', str(b.name, 60), email, await auth.hashPassword(String(b.password)), c.nowStamp());
    res.flash('ok', `Admin ${email} added.`);
  }
  res.redirect('/admin/settings#sec-admins');
});

router.post('/admins/:id/delete', (req, res) => {
  const id = Number(req.params.id);
  if (id === req.admin.id) res.flash('error', 'You cannot remove yourself.');
  else {
    // Keep the row (no password, no email) so the payments they approved still show their name.
    run("UPDATE admins SET password_hash = '', email = 'removed-' || id WHERE id = ?", id);
    auth.endAllSessions('admin', id);
    res.flash('ok', 'Admin removed.');
  }
  res.redirect('/admin/settings#sec-admins');
});

router.post('/admins/:id/reset', async (req, res) => {
  const a = one("SELECT * FROM admins WHERE id = ? AND password_hash != ''", Number(req.params.id));
  if (!a) return res.redirect('/admin/settings');
  const pw = auth.tempPassword() + auth.tempPassword().slice(0, 4);
  run('UPDATE admins SET password_hash = ? WHERE id = ?', await auth.hashPassword(pw), a.id);
  auth.endAllSessions('admin', a.id);
  res.page('admin/temp_password', { title: 'Temporary password', nav: 'settings', who: a.name, detail: a.email, pw, wa: null, back: '/admin/settings#sec-admins' });
});

router.post('/me', (req, res) => {
  const name = str((req.body || {}).name, 60);
  if (name.length < 2) res.flash('error', 'Enter your name.');
  else {
    run('UPDATE admins SET name = ? WHERE id = ?', name, req.admin.id);
    res.flash('ok', 'Name saved.');
  }
  res.redirect('/admin/settings#sec-account');
});

router.post('/password', async (req, res) => {
  const b = req.body || {};
  if (!(await auth.checkPassword(String(b.current || ''), req.admin.password_hash))) res.flash('error', 'Current password is wrong.');
  else if (String(b.password || '').length < 8) res.flash('error', 'New password needs at least 8 characters.');
  else {
    run('UPDATE admins SET password_hash = ? WHERE id = ?', await auth.hashPassword(String(b.password)), req.admin.id);
    res.flash('ok', 'Password changed.');
  }
  res.redirect('/admin/settings#sec-password');
});

// ---------- Import from WordPress (CSV) ----------

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"' && s[i + 1] === '"') (cell += '"'), i++;
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') (row.push(cell), (cell = ''));
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

const HEADER_ALIASES = {
  reg_no: ['reg_no', 'registration_no', 'registration_number', 'reg', 'regno', 'chit_no'],
  name: ['name', 'customer', 'customer_name'],
  email: ['email', 'email_id'],
  phone: ['phone', 'mobile', 'contact', 'phone_no', 'mobile_no'],
  address: ['address'],
  city: ['city'],
  pincode: ['pincode', 'pin', 'pin_code'],
  amount: ['scheme', 'amount', 'monthly_amount', 'plan'],
  start_month: ['start', 'start_month'],
  end_month: ['end', 'end_month'],
  months_paid: ['months_paid', 'paid', 'paid_months'],
  status: ['status'],
  remarks: ['remarks', 'remark', 'notes'],
  joined_on: ['joined_on', 'date', 'created', 'created_at', 'joined'],
};

function mapHeaders(header) {
  const norm = header.map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const idx = {};
  for (const [key, names] of Object.entries(HEADER_ALIASES)) {
    const i = norm.findIndex((h) => names.includes(h));
    if (i >= 0) idx[key] = i;
  }
  return idx;
}

function validateImport(rows, season) {
  const idx = mapHeaders(rows[0]);
  const missing = ['name', 'phone', 'amount'].filter((k) => idx[k] === undefined);
  if (missing.length) return { fatal: `Missing column(s): ${missing.join(', ')}. The first row must be the column names.` };
  const out = [];
  // Registration numbers are always made automatically; the preview shows the numbers they will get.
  const used = data.usedRegNos(season.year);
  for (const r of rows.slice(1)) {
    const g = (k) => (idx[k] === undefined ? '' : String(r[idx[k]] ?? '').trim());
    const errors = [];
    const warnings = [];
    const phone = g('phone').replace(/\D/g, '').slice(-10);
    const amount = Number(g('amount').replace(/[^\d.]/g, ''));
    let start = c.parseMonthInput(g('start_month'));
    let end = c.parseMonthInput(g('end_month'));
    let months = null;
    let paid = 0;
    const st = g('status').match(/(\d+)\s*\/\s*(\d+)/);
    if (st) (paid = Number(st[1])), (months = Number(st[2]));
    if (g('months_paid')) paid = Number(g('months_paid').replace(/\D/g, '')) || 0;
    if (start && end) months = c.monthCount(start, end);
    else if (start && months) end = c.addMonths(start, months - 1);
    else if (end && months) start = c.addMonths(end, -(months - 1));
    else if (start) (end = season.end_month), (months = c.monthCount(start, end));
    const joined = c.parseMonthInput(g('joined_on')) ? null : g('joined_on').slice(0, 10);
    if (!g('name')) errors.push('No name');
    if (!phone) errors.push('No phone');
    else if (!/^[6-9]\d{9}$/.test(phone)) warnings.push('Phone looks wrong');
    if (!(amount > 0)) errors.push('No scheme amount');
    if (!start || !(months >= 1 && months <= 24)) errors.push('Start/end month or months unclear');
    if (paid > (months || 0)) errors.push('Paid months more than total');
    let reg_no = '';
    if (!errors.length) used.push((reg_no = c.nextRegNo(season.year, start, used, settings().reg_start)));
    out.push({
      reg_no, name: g('name').replace(/,\s*$/, ''), email: g('email').toLowerCase(), phone, address: g('address'), city: g('city'), pincode: g('pincode'),
      amount, start_month: start, end_month: end, months, paid, remarks: g('remarks'),
      joined_on: c.isDate(joined) ? joined : start ? `${start}-01` : null, errors, warnings,
    });
  }
  return { rows: out };
}

// ---------- Import old collections (payments) ----------

const PAYMENT_HEADERS = {
  reg_no: ['reg_no', 'registration_no', 'registration_number', 'reg', 'regno', 'chit_no'],
  phone: ['phone', 'mobile', 'contact', 'phone_no', 'mobile_no'],
  scheme: ['scheme', 'monthly_amount', 'plan'],
  paid_on: ['paid_on', 'date', 'payment_date', 'paid_date', 'collected_on'],
  amount: ['amount', 'paid', 'amount_paid', 'paid_amount'],
  months: ['months', 'months_paid', 'no_of_months'],
  method: ['method', 'mode', 'payment_mode', 'payment_method'],
  utr: ['utr', 'utr_no', 'transaction_id', 'txn_id', 'reference'],
  note: ['note', 'notes', 'remarks', 'remark'],
};
const METHOD_WORDS = { upi: ['upi', 'gpay', 'google_pay', 'phonepe', 'phone_pe', 'paytm', 'bhim', 'online', 'neft', 'imps', 'bank'], cash: ['cash'] };

// Each row becomes one approved payment on an existing registration, found by its registration number,
// or by the mobile number (plus the monthly amount when the customer has more than one).
function validatePaymentImport(rows) {
  const norm = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
  const idx = {};
  for (const [key, names] of Object.entries(PAYMENT_HEADERS)) {
    const i = norm.findIndex((h) => names.includes(h));
    if (i >= 0) idx[key] = i;
  }
  if (idx.reg_no === undefined && idx.phone === undefined) return { fatal: 'Add a reg_no or phone column, so each payment can be matched to a registration.' };
  const missing = ['paid_on', 'amount'].filter((k) => idx[k] === undefined);
  if (missing.length) return { fatal: `Missing column(s): ${missing.join(', ')}. The first row must be the column names.` };
  const counts = data.paymentCounts();
  const added = new Map(); // chit id -> months added by earlier rows of this file
  const utrs = new Set(all("SELECT utr FROM payments WHERE utr IS NOT NULL AND status != 'rejected'").map((r) => r.utr));
  const out = [];
  for (const r of rows.slice(1)) {
    if (!r.some((x) => String(x || '').trim())) continue;
    const g = (k) => (idx[k] === undefined ? '' : String(r[idx[k]] ?? '').trim());
    const errors = [];
    const warnings = [];
    const regNo = g('reg_no').toUpperCase().replace(/\s+/g, '');
    const phone = data.normalizePhone(g('phone'));
    const scheme = Number(g('scheme').replace(/[^\d.]/g, '')) || null;
    let chit = null;
    if (regNo) {
      chit = data.chitByReg(regNo);
      if (!chit) errors.push(`No registration ${regNo}`);
    } else if (phone) {
      const list = all(
        `SELECT ch.* FROM chits ch JOIN customers cu ON cu.id = ch.customer_id
         WHERE cu.phone = ? AND ch.deleted_at IS NULL AND ch.status != 'cancelled'${scheme ? ' AND ch.monthly_amount = ?' : ''} ORDER BY ch.id`,
        phone, ...(scheme ? [scheme] : [])
      );
      if (list.length === 1) chit = list[0];
      else if (!list.length) errors.push(`No registration for ${phone}${scheme ? ` at ${inr(scheme)} a month` : ''}`);
      else errors.push(`${phone} has ${list.length} registrations: add reg_no or scheme`);
    } else errors.push('No reg_no or phone');
    const paidOn = c.parseDateInput(g('paid_on'));
    if (!paidOn) errors.push('Date unclear (use 2026-12-05 or 05-12-2026)');
    else if (paidOn > c.today()) errors.push('Date is in the future');
    const amount = Number(g('amount').replace(/[^\d.]/g, ''));
    if (!(amount > 0)) errors.push('No amount');
    let months = Number(g('months').replace(/\D/g, '')) || null;
    if (chit && amount > 0 && !months) {
      if (amount % chit.monthly_amount === 0) months = amount / chit.monthly_amount;
      else errors.push(`${inr(amount)} is not whole months of ${inr(chit.monthly_amount)}: add a months column`);
    }
    if (chit && months && amount > 0 && amount !== months * chit.monthly_amount) warnings.push(`Expected ${inr(months * chit.monthly_amount)} for ${months} month${months === 1 ? '' : 's'}`);
    if (chit && months) {
      const done = (counts.get(chit.id) || { approved: 0, pending: 0 }).approved + (added.get(chit.id) || 0);
      if (done + months > chit.months) errors.push(`Only ${Math.max(0, chit.months - done)} of ${chit.months} months left to pay`);
      else if (paidOn && one("SELECT id FROM payments WHERE chit_id = ? AND amount = ? AND substr(reviewed_at, 1, 10) = ? AND status = 'approved'", chit.id, amount, paidOn)) {
        errors.push('Already recorded (same registration, date and amount)');
      }
    }
    const word = g('method').toLowerCase().replace(/[^a-z]+/g, '_').replace(/^_|_$/g, '');
    const method = Object.keys(METHOD_WORDS).find((k) => METHOD_WORDS[k].includes(word)) || (word ? 'other' : 'other');
    const utr = g('utr').replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || null;
    if (utr && utrs.has(utr)) warnings.push('UTR already used');
    if (utr) utrs.add(utr);
    if (!errors.length) added.set(chit.id, (added.get(chit.id) || 0) + months);
    out.push({
      chit_id: chit ? chit.id : null, reg_no: chit ? chit.reg_no : regNo, who: chit ? one('SELECT name FROM customers WHERE id = ?', chit.customer_id).name : phone,
      monthly: chit ? chit.monthly_amount : null, paid_on: paidOn, amount, months, method, utr, note: g('note').slice(0, 200), errors, warnings,
    });
  }
  return { rows: out };
}

router.get('/import/payments-sample.csv', (req, res) => {
  const lines = [
    ['CHIT2027D0051', '', '', '2026-12-05', '500', '', 'UPI', '412345678901', ''],
    ['', '9876543210', '1000', '06-12-2026', '2000', '2', 'Cash', '', 'Paid at shop'],
  ].map((r) => r.map(csvCell).join(','));
  sendCsv(res, 'diwali-fund-collections-sample.csv', ['reg_no', 'phone', 'scheme', 'paid_on', 'amount', 'months', 'method', 'utr', 'note'], lines);
});

router.post('/import/payments', upload.single('csv'), auth.checkCsrf, (req, res) => {
  const fail = (msg) => {
    res.flash('error', msg);
    res.redirect('/admin/import#collections');
  };
  if (!req.file) return fail('Choose a CSV file.');
  const rows = parseCsv(req.file.buffer.toString('utf8'));
  if (rows.length < 2) return fail('The file has no rows.');
  const result = validatePaymentImport(rows);
  if (result.fatal) return fail(result.fatal);
  const token = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(DATA_DIR, 'tmp', `import-${token}.json`), JSON.stringify({ kind: 'payments', rows: result.rows }));
  res.page('admin/import', { title: 'Collections import preview', nav: 'settings', payPreview: result.rows, token, preview: null });
});

router.get('/import', (req, res) => {
  res.page('admin/import', { title: 'Import old customers', nav: 'settings', seasons: all('SELECT * FROM seasons WHERE deleted_at IS NULL ORDER BY year DESC'), preview: null, noLogin: neverLoggedIn() });
});

// A ready-to-fill example file for the import.
router.get('/import/sample.csv', (req, res) => {
  const head = ['name', 'phone', 'email', 'address', 'city', 'pincode', 'scheme', 'start', 'end', 'months_paid', 'joined_on', 'remarks'];
  const lines = [
    ['Kumar R', '9876543210', 'kumar@gmail.com', '12 Main Road', 'Sivakasi', '626123', '500', "OCT'26", "SEP'27", '2', '2026-10-03', '12 Month Scheme'],
    ['Revathi S', '9876501234', '', '5 Gandhi Street', 'Madurai', '625001', '1000', 'Nov 2026', 'Sep 2027', '1', '2026-11-05', ''],
    ['Senthil Kumar', '9123456780', '', '8 Bazaar Road', 'Virudhunagar', '626001', '300', '2026-12', '2027-09', '0', '2026-12-01', ''],
  ].map((r) => r.map(csvCell).join(','));
  sendCsv(res, 'diwali-fund-import-sample.csv', head, lines);
});

// Customers with a registration who have never logged in: the shop can make them a new password.
const neverLoggedIn = () => all(
  `SELECT cu.id, cu.name, cu.phone, cu.password_hash IS NOT NULL AS has_pw, group_concat(ch.reg_no, ' ') AS reg_nos
   FROM customers cu JOIN chits ch ON ch.customer_id = cu.id AND ch.deleted_at IS NULL AND ch.status != 'cancelled'
   WHERE cu.last_login_at IS NULL GROUP BY cu.id ORDER BY MIN(ch.reg_no)`
);

// Keeps the new logins for one download and adds each WhatsApp link.
function shareLogins(list, appUrl) {
  const token = crypto.randomBytes(12).toString('hex');
  if (list.length) fs.writeFileSync(path.join(DATA_DIR, 'tmp', `logins-${token}.json`), JSON.stringify(list));
  for (const l of list) l.wa = waLink(l.phone, fillTpl(settings().wa_password, { name: l.name, phone: l.phone, password: l.pw, link: `${appUrl}/login` }));
  return { logins: list, token };
}

router.post('/import/logins', async (req, res) => {
  const ids = new Set([].concat((req.body || {}).ids || []).map(Number));
  const list = [];
  for (const cu of neverLoggedIn().filter((x) => ids.has(x.id))) {
    const pw = auth.tempPassword();
    run('UPDATE customers SET password_hash = ? WHERE id = ?', await auth.hashPassword(pw), cu.id);
    list.push({ name: cu.name, phone: cu.phone, pw, reg_nos: cu.reg_nos.split(' ') });
  }
  if (!list.length) {
    res.flash('error', 'Tick at least one customer.');
    return res.redirect('/admin/import#logins');
  }
  res.page('admin/import', { title: 'New customer logins', nav: 'settings', preview: null, done: { made: true, ...shareLogins(list, res.locals.appUrl) } });
});

// One-time download of the logins created by the last import.
router.get('/import/logins/:token', (req, res) => {
  const token = String(req.params.token);
  const file = path.join(DATA_DIR, 'tmp', `logins-${token}.json`);
  if (!/^[a-f0-9]{24}$/.test(token) || !fs.existsSync(file)) {
    res.flash('error', 'This list was already downloaded or has expired. Use "Reset password" on a registration to make a new one.');
    return res.redirect('/admin/import');
  }
  const logins = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.unlinkSync(file);
  const link = `${res.locals.appUrl}/login`;
  sendCsv(res, `customer-logins-${c.today()}.csv`, ['Name', 'Mobile', 'Registration', 'Temporary password', 'Login at'],
    logins.map((l) => [l.name, l.phone, l.reg_nos.join(' '), l.pw, link].map(csvCell).join(',')));
});

router.post('/import', upload.single('csv'), auth.checkCsrf, (req, res) => {
  const seasons = all('SELECT * FROM seasons WHERE deleted_at IS NULL ORDER BY year DESC');
  const season = data.seasonById(int((req.body || {}).season_id));
  const fail = (msg) => {
    res.flash('error', msg);
    res.redirect('/admin/import');
  };
  if (!season) return fail('Choose the season these registrations belong to.');
  if (!req.file) return fail('Choose a CSV file.');
  const rows = parseCsv(req.file.buffer.toString('utf8'));
  if (rows.length < 2) return fail('The file has no rows.');
  const result = validateImport(rows, season);
  if (result.fatal) return fail(result.fatal);
  const token = crypto.randomBytes(12).toString('hex');
  fs.writeFileSync(path.join(DATA_DIR, 'tmp', `import-${token}.json`), JSON.stringify({ season_id: season.id, rows: result.rows }));
  res.page('admin/import', { title: 'Import preview', nav: 'settings', seasons, season, preview: result.rows, token });
});

router.post('/import/confirm', async (req, res) => {
  const token = String((req.body || {}).token || '');
  const file = path.join(DATA_DIR, 'tmp', `import-${token}.json`);
  if (!/^[a-f0-9]{24}$/.test(token) || !fs.existsSync(file)) {
    res.flash('error', 'This import expired. Please upload the file again.');
    return res.redirect('/admin/import');
  }
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.unlinkSync(file);
  if (saved.kind === 'payments') {
    // Checked again here: payments may have been added since the preview.
    let imported = 0;
    let skipped = 0;
    tx(() => {
      for (const r of saved.rows) {
        const chit = !r.errors.length && data.chitById(r.chit_id);
        const counts = chit && (data.paymentCounts([chit.id]).get(chit.id) || { approved: 0 });
        if (!chit || counts.approved + r.months > chit.months) {
          skipped++;
          continue;
        }
        const at = `${r.paid_on} 12:00:00`;
        run(`INSERT INTO payments (chit_id, months_count, amount, method, utr, note, status, reviewed_by, reviewed_at, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?, 'admin', ?)`,
          chit.id, r.months, r.amount, r.method, r.utr, r.note || 'Imported collection', req.admin.id, at, at);
        data.syncChitStatus(chit.id);
        imported++;
      }
    });
    return res.page('admin/import', { title: 'Import done', nav: 'settings', preview: null, payDone: { imported, skipped } });
  }
  const { season_id, rows } = saved;
  const season = data.seasonById(season_id);
  if (!season) {
    res.flash('error', 'This season was deleted. Please upload the file again and choose another season.');
    return res.redirect('/admin/import');
  }
  const now = c.nowStamp();

  // Every customer who cannot log in yet gets a random temporary password (hashed before the write).
  // That includes customers left from a deleted import, who never logged in and have no registration now.
  const logins = new Map(); // phone -> { name, phone, pw, hash, reg_nos }
  const kept = new Set(); // phones that keep the password they already have
  for (const r of rows) {
    if (r.errors.length || logins.has(r.phone)) continue;
    const cu = one('SELECT password_hash, last_login_at, EXISTS (SELECT 1 FROM chits WHERE customer_id = customers.id AND deleted_at IS NULL) AS has_chit FROM customers WHERE phone = ?', r.phone);
    if (cu && cu.password_hash && (cu.last_login_at || cu.has_chit)) {
      kept.add(r.phone);
      continue;
    }
    const pw = auth.tempPassword();
    logins.set(r.phone, { name: r.name, phone: r.phone, pw, hash: await auth.hashPassword(pw), reg_nos: [] });
  }

  let imported = 0;
  let skipped = 0;
  tx(() => {
    for (const r of rows) {
      if (r.errors.length) {
        skipped++;
        continue;
      }
      const login = logins.get(r.phone);
      let cu = one('SELECT id, password_hash FROM customers WHERE phone = ?', r.phone);
      if (!cu) {
        cu = { id: Number(run('INSERT INTO customers (name, phone, email, address, city, pincode, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          r.name, r.phone, r.email || null, r.address || null, r.city || null, r.pincode || null, login ? login.hash : null, now).lastInsertRowid) };
      } else if (login && !login.reg_nos.length) {
        run('UPDATE customers SET password_hash = ? WHERE id = ?', login.hash, cu.id);
      }
      const regNo = c.nextRegNo(season.year, r.start_month, data.usedRegNos(season.year), settings().reg_start);
      const chitId = Number(run(
        `INSERT INTO chits (reg_no, customer_id, season_id, monthly_amount, months, start_month, end_month, bonus_amount, status, remarks, joined_on, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        regNo, cu.id, season_id, r.amount, r.months, r.start_month, r.end_month, r.amount, r.paid >= r.months ? 'completed' : 'active', r.remarks || null, r.joined_on, now
      ).lastInsertRowid);
      if (r.paid > 0) {
        run(`INSERT INTO payments (chit_id, months_count, amount, method, note, status, reviewed_by, reviewed_at, created_by, created_at)
             VALUES (?, ?, ?, 'imported', 'Imported from old records', 'approved', ?, ?, 'admin', ?)`,
          chitId, r.paid, r.paid * r.amount, req.admin.id, now, now);
      }
      if (login) login.reg_nos.push(regNo);
      imported++;
    }
  });

  const list = [...logins.values()].filter((l) => l.reg_nos.length).map(({ hash, ...l }) => l);
  res.page('admin/import', { title: 'Import done', nav: 'settings', preview: null, done: { imported, skipped, kept: kept.size, ...shareLogins(list, res.locals.appUrl) } });
});

module.exports = router;
