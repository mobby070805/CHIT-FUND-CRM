// Customer app: public plans, register/login, dashboard, schedule, pay, profile, and the printable slip/receipt.
const express = require('express');
const { one, all, run, settings } = require('../db');
const c = require('../chit');
const data = require('../data');
const auth = require('../auth');
const { upload, saveImage, sendUpload } = require('../uploads');

const router = express.Router();
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);

// ---------- Public: plans ----------

// Every plan that can still be joined today, from every season open for joining
// (e.g. Diwali 2027: 10 months Dec → Sep and 9 months Jan → Sep). planId picks one; anything else gives the first.
function planContext(planId) {
  const seasons = data.openSeasons();
  if (!seasons.length) return { season: null };
  const now = c.thisMonth();
  const options = seasons.flatMap((season) => data.seasonPlans(season).filter((p) => c.planOpen(p) && p.months >= 1).map((p) => ({
    planId: p.id, season, seasonName: season.name, startMonth: p.start_month, endMonth: season.end_month, months: p.months,
    later: p.start_month > now, amounts: p.amounts, joinUntil: p.join_until,
  })));
  if (!options.length) return { season: seasons[0], open: false, options: [], amounts: [] };
  const pick = options.find((o) => o.planId === Number(planId)) || options[0];
  const manySeasons = new Set(options.map((o) => o.season.id)).size > 1;
  return { ...pick, options, manySeasons, open: true };
}

router.get('/plans', (req, res) => {
  res.page('customer/plans', { title: 'Diwali Fund plans', ...planContext(req.query.plan) });
});

router.get('/plans/:amount', (req, res) => {
  const ctx = planContext(req.query.plan);
  const amount = Number(req.params.amount);
  if (!ctx.season || !ctx.open || !ctx.amounts.includes(amount)) return res.redirect('/plans');
  res.page('customer/plan', { title: 'Plan details', back: `/plans?plan=${ctx.planId}`, amount, t: c.totals(amount, ctx.months), ...ctx });
});

router.get('/terms', (req, res) => {
  // Terms of every open season; with none open, the latest season's.
  let seasons = data.openSeasons();
  if (!seasons.length) seasons = [one('SELECT * FROM seasons WHERE deleted_at IS NULL ORDER BY year DESC, id DESC LIMIT 1')].filter(Boolean);
  res.page('customer/terms', { title: 'Terms & conditions', back: req.customer ? '/profile' : '/plans', seasons });
});

// ---------- Register / login ----------

router.get('/register', (req, res) => {
  if (req.customer) return res.redirect(req.query.amount ? `/plans/${Number(req.query.amount)}?plan=${Number(req.query.plan) || ''}` : '/');
  const ctx = planContext(req.query.plan);
  const amount = Number(req.query.amount) || null;
  res.page('customer/register', { title: 'Create account', back: amount ? `/plans/${amount}?plan=${ctx.planId}` : '/plans', amount, form: {}, errors: {}, ...ctx });
});

router.post('/register', async (req, res) => {
  const b = req.body || {};
  const ctx = planContext(b.plan);
  const amount = Number(b.amount) || null;
  const form = {
    name: str(b.name, 80),
    phone: data.normalizePhone(b.phone),
    email: str(b.email, 120).toLowerCase(),
    address: str(b.address, 300),
    city: str(b.city, 60),
    pincode: str(b.pincode, 6),
  };
  const errors = {};
  if (form.name.length < 2) errors.name = 'Enter your full name.';
  if (!data.validPhone(form.phone)) errors.phone = 'Enter a valid 10-digit mobile number.';
  else if (one('SELECT id FROM customers WHERE phone = ?', form.phone)) errors.phone = 'This number is already registered. Please log in.';
  if (!data.validEmail(form.email)) errors.email = 'Enter a valid email or leave it empty.';
  if (form.address.length < 5) errors.address = 'Enter your delivery address.';
  if (form.pincode && !/^\d{6}$/.test(form.pincode)) errors.pincode = 'Pincode is 6 digits.';
  if (String(b.password || '').length < 6) errors.password = 'Use at least 6 characters.';
  if (!b.agree) errors.agree = 'Please accept the terms to continue.';
  if (amount && (!ctx.season || !ctx.open || !ctx.amounts.includes(amount))) errors.amount = 'This plan is not open for joining.';
  if (Object.keys(errors).length) {
    return res.status(400).page('customer/register', { title: 'Create account', back: '/plans', amount, form, errors, ...ctx });
  }
  const r = run(
    'INSERT INTO customers (name, phone, email, address, city, pincode, password_hash, email_reminders, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    form.name, form.phone, form.email || null, form.address, form.city || null, form.pincode || null,
    await auth.hashPassword(String(b.password)), b.email_reminders ? 1 : 0, c.nowStamp()
  );
  const customerId = Number(r.lastInsertRowid);
  auth.startSession(res, 'customer', customerId);
  if (amount) {
    const chitId = data.createChit({ customerId, season: ctx.season, amount, startMonth: ctx.startMonth, remarks: settings().slip_remarks });
    data.notify('joined', chitId);
    res.flash('ok', 'Welcome! Your plan is created. Pay the first installment to start.');
    return res.redirect(`/pay?chit=${chitId}`);
  }
  res.flash('ok', 'Welcome! Choose a plan to start saving.');
  res.redirect('/plans');
});

router.get('/login', (req, res) => {
  if (req.customer) return res.redirect('/');
  res.page('customer/login', { title: 'Login', next: auth.safeNext(req.query.next, '/'), phone: '', error: null });
});

router.post('/login', async (req, res) => {
  const b = req.body || {};
  const phone = data.normalizePhone(b.phone);
  const next = auth.safeNext(b.next, '/');
  const fail = (error) => res.status(400).page('customer/login', { title: 'Login', next, phone, error });
  if (auth.tooMany(`c:${req.ip}:${phone}`, 5, 15 * 60e3)) return fail('Too many attempts. Please wait 15 minutes and try again.');
  const cu = one('SELECT * FROM customers WHERE phone = ?', phone);
  if (cu && !cu.password_hash) return fail('Your account does not have a password yet. Tap "Forgot password" and we will send you one on WhatsApp.');
  if (!cu) return fail('This mobile number is not registered here. Check the number, or chat with us on WhatsApp.');
  // A password copied from WhatsApp often brings a space or the sentence's full stop along: try it without them too.
  const typed = String(b.password || '');
  const clean = typed.trim().replace(/\.$/, '');
  const ok = (await auth.checkPassword(typed, cu.password_hash)) || (clean !== typed && (await auth.checkPassword(clean, cu.password_hash)));
  if (!ok) return fail('The password is wrong. Check it, or tap "Forgot password" and we will send you a new one.');
  auth.startSession(res, 'customer', cu.id);
  res.redirect(next);
});

router.post('/logout', (req, res) => {
  auth.endSession(req, res, 'customer');
  res.redirect('/login');
});

// ---------- Logged-in customer ----------

router.get('/', (req, res) => {
  if (!req.customer) return res.page('customer/welcome', { title: 'Welcome', ...planContext() });
  const chits = data.customerChits(req.customer.id);
  const year = Number(c.today().slice(0, 4));
  // Delivered chits stay on Home until the season's year is over.
  const live = chits.filter((x) => ['active', 'completed'].includes(x.status) || (x.status === 'delivered' && x.season && x.season.year >= year));
  const payments = chits.length
    ? all(
        `SELECT p.*, ch.reg_no FROM payments p JOIN chits ch ON ch.id = p.chit_id
         WHERE ch.customer_id = ? AND ch.deleted_at IS NULL ORDER BY p.id DESC LIMIT 6`,
        req.customer.id
      )
    : [];
  res.page('customer/home', { title: 'Home', nav: 'home', live, payments, ctx: planContext() });
});

router.post('/join', auth.requireCustomer, (req, res) => {
  const ctx = planContext((req.body || {}).plan);
  const amount = Number((req.body || {}).amount);
  if (!ctx.season || !ctx.open || !ctx.amounts.includes(amount)) {
    res.flash('error', 'This plan is not open for joining.');
    return res.redirect('/plans');
  }
  const chitId = data.createChit({ customerId: req.customer.id, season: ctx.season, amount, startMonth: ctx.startMonth, remarks: settings().slip_remarks });
  data.notify('joined', chitId);
  res.flash('ok', 'Plan created. Pay the first installment to start.');
  res.redirect(`/pay?chit=${chitId}`);
});

function pickChit(req, chits) {
  const id = Number(req.query.chit || (req.body && req.body.chit_id));
  return chits.find((x) => x.id === id) || chits[0] || null;
}

router.get('/schedule', auth.requireCustomer, (req, res) => {
  const chits = data.customerChits(req.customer.id).filter((x) => x.status !== 'cancelled');
  const chit = pickChit(req, chits);
  const payments = chit ? all("SELECT * FROM payments WHERE chit_id = ? AND status = 'approved' ORDER BY id", chit.id) : [];
  // Which approved payment covered each month (payments fill months in order).
  const paidBy = [];
  for (const p of payments) for (let i = 0; i < p.months_count; i++) paidBy.push(p);
  res.page('customer/schedule', { title: 'Payment schedule', nav: 'schedule', chits, chit, paidBy });
});

router.get('/pay', auth.requireCustomer, (req, res) => {
  const chits = data.customerChits(req.customer.id).filter((x) => x.status === 'active');
  if (!chits.length) return res.redirect(data.customerChits(req.customer.id).length ? '/' : '/plans');
  const chit = pickChit(req, chits);
  const s = chit.summary;
  const n = Math.max(1, Math.min(Number(req.query.n) || 1, s.payable || 1));
  const amount = n * chit.monthly_amount;
  const S = settings();
  const upiLink = S.upi_id
    ? `upi://pay?pa=${encodeURIComponent(S.upi_id)}&pn=${encodeURIComponent(S.payee_name || S.business_name)}&am=${amount}&cu=INR&tn=${encodeURIComponent(chit.reg_no)}`
    : null;
  res.page('customer/pay', { title: 'Pay installment', nav: 'pay', chits, chit, s, n, amount, upiLink, error: req.query.error || null });
});

router.post('/pay', auth.requireCustomer, upload.single('screenshot'), auth.checkCsrf, (req, res) => {
  const b = req.body || {};
  const back = (msg) => res.redirect(`/pay?chit=${Number(b.chit_id) || ''}&n=${Number(b.months) || 1}&error=${encodeURIComponent(msg)}`);
  if (auth.tooMany(`pay:${req.customer.id}`, 20, 3600e3)) return back('Too many uploads. Please try again in an hour.');
  const chits = data.customerChits(req.customer.id).filter((x) => x.status === 'active');
  const chit = chits.find((x) => x.id === Number(b.chit_id));
  if (!chit) return back('Please choose your plan.');
  const n = Number(b.months);
  if (!(n >= 1 && n <= chit.summary.payable)) return back('Those months are already paid or awaiting verification.');
  if (!req.file) return back('Please upload the payment screenshot.');
  const shot = saveImage(req.file);
  if (!shot) return back('The screenshot must be a JPG, PNG or WebP image.');
  const utr = str(b.utr, 40).replace(/[^A-Za-z0-9]/g, '') || null;
  const r = run(
    `INSERT INTO payments (chit_id, months_count, amount, method, utr, screenshot_path, status, created_by, created_at)
     VALUES (?, ?, ?, 'upi', ?, ?, 'pending', 'customer', ?)`,
    chit.id, n, n * chit.monthly_amount, utr, shot, c.nowStamp()
  );
  data.notify('paid', chit.id, Number(r.lastInsertRowid));
  res.redirect(`/pay/done/${r.lastInsertRowid}`);
});

router.get('/pay/done/:id', auth.requireCustomer, (req, res) => {
  const p = one(
    'SELECT p.*, ch.reg_no, ch.months FROM payments p JOIN chits ch ON ch.id = p.chit_id WHERE p.id = ? AND ch.customer_id = ?',
    Number(req.params.id), req.customer.id
  );
  if (!p) return res.redirect('/');
  res.page('customer/pay_done', { title: 'Payment submitted', p });
});

router.get('/profile', auth.requireCustomer, (req, res) => {
  const chits = data.customerChits(req.customer.id);
  const receipts = all(
    `SELECT p.*, ch.reg_no FROM payments p JOIN chits ch ON ch.id = p.chit_id
     WHERE ch.customer_id = ? AND ch.deleted_at IS NULL AND p.status = 'approved' AND p.method != 'imported' ORDER BY p.id DESC LIMIT 50`,
    req.customer.id
  );
  res.page('customer/profile', { title: 'Profile', nav: 'profile', chits, receipts, errors: {}, edit: req.query.edit === '1' });
});

router.post('/profile', auth.requireCustomer, (req, res) => {
  const b = req.body || {};
  const f = {
    name: str(b.name, 80),
    email: str(b.email, 120).toLowerCase(),
    address: str(b.address, 300),
    city: str(b.city, 60),
    pincode: str(b.pincode, 6),
  };
  if (f.name.length < 2 || !data.validEmail(f.email) || (f.pincode && !/^\d{6}$/.test(f.pincode))) {
    res.flash('error', 'Please check your name, email and pincode.');
    return res.redirect('/profile?edit=1');
  }
  run(
    'UPDATE customers SET name = ?, email = ?, address = ?, city = ?, pincode = ?, email_reminders = ? WHERE id = ?',
    f.name, f.email || null, f.address, f.city || null, f.pincode || null, b.email_reminders ? 1 : 0, req.customer.id
  );
  res.flash('ok', 'Profile saved.');
  res.redirect('/profile');
});

router.post('/profile/password', auth.requireCustomer, async (req, res) => {
  const b = req.body || {};
  if (!(await auth.checkPassword(String(b.current || ''), req.customer.password_hash))) {
    res.flash('error', 'Current password is wrong.');
    return res.redirect('/profile');
  }
  if (String(b.password || '').length < 6) {
    res.flash('error', 'New password needs at least 6 characters.');
    return res.redirect('/profile');
  }
  run('UPDATE customers SET password_hash = ? WHERE id = ?', await auth.hashPassword(String(b.password)), req.customer.id);
  res.flash('ok', 'Password changed.');
  res.redirect('/profile');
});

// ---------- Shared by customer (own records) and admin ----------

function canSee(req, customerId) {
  return Boolean(req.admin) || (req.customer && req.customer.id === customerId);
}

router.get('/slip/:regNo', (req, res) => {
  const chit = data.chitByReg(String(req.params.regNo));
  if (!chit) return res.status(404).page('error', { title: 'Not found', message: 'Registration not found.' });
  if (!canSee(req, chit.customer_id)) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  data.withSummaries([chit]);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  res.page('print/slip', { title: chit.reg_no, layout: false, chit, cu, s: chit.summary, autoprint: req.query.print === '1', generated: c.nowStamp() });
});

router.get('/receipts/:id', (req, res) => {
  const p = one("SELECT * FROM payments WHERE id = ? AND status = 'approved'", Number(req.params.id));
  const chit = p && data.chitById(p.chit_id);
  if (!chit) return res.status(404).page('error', { title: 'Not found', message: 'Receipt not found.' });
  if (!canSee(req, chit.customer_id)) return res.redirect(`/login?next=${encodeURIComponent(req.originalUrl)}`);
  // Which months this payment covered: months paid by earlier approved payments come first.
  const before = one("SELECT COALESCE(SUM(months_count), 0) AS n FROM payments WHERE chit_id = ? AND status = 'approved' AND id < ?", chit.id, p.id).n;
  const fromMonth = c.addMonths(chit.start_month, Math.min(before, chit.months - 1));
  const toMonth = c.addMonths(chit.start_month, Math.min(before + p.months_count, chit.months) - 1);
  data.withSummaries([chit]);
  const cu = one('SELECT * FROM customers WHERE id = ?', chit.customer_id);
  res.page('print/receipt', { title: `Receipt ${p.id}`, layout: false, p, chit, cu, before, fromMonth, toMonth, autoprint: req.query.print === '1' });
});

router.get('/payments/:id/screenshot', (req, res) => {
  const p = one('SELECT p.screenshot_path, ch.customer_id FROM payments p JOIN chits ch ON ch.id = p.chit_id WHERE p.id = ?', Number(req.params.id));
  if (!p || !canSee(req, p.customer_id)) return res.status(404).end();
  sendUpload(res, p.screenshot_path);
});

router.get('/media/:key', (req, res) => {
  const key = { qr: 'qr_path', logo: 'logo_path', mark: 'mark_path', side: 'side_path' }[req.params.key];
  if (!key) return res.status(404).end();
  const file = settings()[key];
  if (req.query.download && file) res.attachment(`chakra-${req.params.key}${require('node:path').extname(file)}`);
  sendUpload(res, file);
});

module.exports = router;
