// Demo data for local testing: one admin, one open season, three fake customers.
// Run with: npm run seed   (refuses to run if customers already exist)
const { one, run } = require('./db');
const c = require('./chit');
const data = require('./data');
const auth = require('./auth');

(async () => {
  if (one('SELECT COUNT(*) AS n FROM customers').n > 0) {
    console.log('Customers already exist; seed skipped.');
    return;
  }
  const now = c.nowStamp();
  const email = process.env.ADMIN_EMAIL || 'admin@example.com';
  const password = process.env.ADMIN_PASSWORD || 'admin12345';
  if (!one('SELECT id FROM admins WHERE email = ?', email)) {
    run('INSERT INTO admins (name, email, password_hash, created_at) VALUES (?, ?, ?, ?)', 'Admin', email, await auth.hashPassword(password), now);
  }

  let season = one('SELECT * FROM seasons WHERE year = 2027');
  if (!season) {
    const id = Number(run(
      `INSERT INTO seasons (name, year, end_month, due_day, grace_days, join_until, joining_open, terms, missed_text, created_at)
       VALUES ('Diwali 2027', 2027, '2027-09', 5, 0, '2027-07-31', 1, ?, ?, ?)`,
      'Pay your installment by the due date every month.\nThe bonus month is added only after all months are paid.\nThe total value is given as crackers at the price-list discount, not as cash.\nDelivery is free up to the pickup location.',
      'You can pay a missed month any time before the last installment. Your bonus is added once every month is paid.',
      now
    ).lastInsertRowid);
    run('INSERT INTO season_plans (season_id, start_month, join_until, amounts, created_at) VALUES (?, ?, ?, ?, ?)', id, c.addMonths(c.thisMonth(), -4), '2027-07-31', '300,400,500,750,1000,1500,2000,2500', now);
    data.syncSeasonFromPlans(id);
    season = data.seasonById(id);
  }

  // Demo customers start 4 months ago so they have history; everyone's password is "demo1234".
  const start = c.addMonths(c.thisMonth(), -4);
  const pw = await auth.hashPassword('demo1234');
  const people = [
    { name: 'Priya Demo', phone: '9000000001', amount: 1000, paid: 5, pending: 0 },
    { name: 'Arun Demo', phone: '9000000002', amount: 500, paid: 4, pending: 1 },
    { name: 'Meena Demo', phone: '9000000003', amount: 750, paid: 2, pending: 0 },
  ];
  for (const p of people) {
    const cid = Number(run(
      'INSERT INTO customers (name, phone, email, address, city, pincode, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      p.name, p.phone, null, '12 Sample Street, Gandhi Nagar', 'Coimbatore', '641062', pw, now
    ).lastInsertRowid);
    const chitId = data.createChit({ customerId: cid, season, amount: p.amount, startMonth: start, remarks: '10 Month Scheme. Delivery free until pickup location.', joinedOn: `${start}-02` });
    if (p.paid) {
      run(`INSERT INTO payments (chit_id, months_count, amount, method, status, reviewed_at, created_by, created_at) VALUES (?, ?, ?, 'cash', 'approved', ?, 'admin', ?)`,
        chitId, p.paid, p.paid * p.amount, now, now);
    }
    if (p.pending) {
      run(`INSERT INTO payments (chit_id, months_count, amount, method, utr, status, created_by, created_at) VALUES (?, ?, ?, 'upi', '412345678901', 'pending', 'customer', ?)`,
        chitId, p.pending, p.pending * p.amount, now);
    }
  }
  console.log(`Seeded. Admin: ${email} / ${process.env.ADMIN_PASSWORD ? '(from ADMIN_PASSWORD)' : password}. Customers 9000000001-3 / demo1234.`);
})();
