// Hourly housekeeping inside the web process: session cleanup, nightly backup, optional email reminders.
const fs = require('node:fs');
const path = require('node:path');
const { db, all, run, BACKUP_DIR } = require('./db');
const c = require('./chit');
const data = require('./data');
const mail = require('./mail');
const { cleanupSessions } = require('./auth');
const { inr, fmtDate } = require('./view');

function backup() {
  const file = path.join(BACKUP_DIR, `app-${c.today()}.db`);
  if (fs.existsSync(file)) return;
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(BACKUP_DIR).filter((f) => /^app-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of old.slice(0, Math.max(0, old.length - 7))) fs.unlinkSync(path.join(BACKUP_DIR, f));
  console.log('Backup written:', path.basename(file));
}

async function emailReminders() {
  if (!mail.enabled()) return;
  if (c.istNow().getUTCHours() < 9) return; // send after 9 AM India time
  const chits = data.withSummaries(
    all(
      `SELECT ch.*, cu.name, cu.email FROM chits ch JOIN customers cu ON cu.id = ch.customer_id
       WHERE ch.status = 'active' AND ch.deleted_at IS NULL AND cu.email IS NOT NULL AND cu.email != '' AND cu.email_reminders = 1`
    )
  );
  const appUrl = (process.env.APP_URL || '').replace(/\/$/, '');
  for (const ch of chits) {
    const s = ch.summary;
    // Look at every unpaid month, not just the oldest, so customers who are behind still get reminders.
    const kindOf = (r) => ({ 3: 'before3', 0: 'due', '-2': 'after2' })[c.daysBetween(c.today(), r.due)];
    const n = s.rows.find((r) => !['paid', 'verifying'].includes(r.status) && kindOf(r));
    if (!n) continue;
    const kind = kindOf(n);
    const r = run('INSERT OR IGNORE INTO reminder_log (chit_id, month, kind, sent_at) VALUES (?, ?, ?, ?)', ch.id, n.month, kind, c.nowStamp());
    if (!r.changes) continue;
    const when = kind === 'after2' ? `was due on ${fmtDate(n.due)}` : `is due on ${fmtDate(n.due)}`;
    const ok = await mail.send(
      ch.email,
      `Diwali Fund: ${inr(ch.monthly_amount)} ${kind === 'after2' ? 'overdue' : 'due'} on ${fmtDate(n.due)}`,
      [
        `Hi ${ch.name},`,
        `Your Diwali Fund installment of ${inr(ch.monthly_amount)} (Month ${n.index} of ${s.months}, ${c.longLabel(n.month)}) ${when}.`,
        `Paid so far: ${inr(s.paidAmount)}. Pending: ${inr(s.pendingAmount)}.`,
      ],
      appUrl ? { text: 'Pay installment', url: `${appUrl}/pay?chit=${ch.id}` } : null
    );
    run("INSERT INTO reminders (chit_id, channel, kind, month, ok, sent_at) VALUES (?, 'email', ?, ?, ?, ?)", ch.id, kind, n.month, ok ? 1 : 0, c.nowStamp());
  }
}

async function tick() {
  try {
    cleanupSessions();
    backup();
    await emailReminders();
  } catch (e) {
    console.error('Hourly job failed:', e);
  }
}

function start() {
  setTimeout(tick, 30 * 1000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}

module.exports = { start, backup };
