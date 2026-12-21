// SQLite via Node's built-in node:sqlite (no native dependency to compile).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));

// On Railway, everything outside a volume is wiped on every deploy. Refuse to start without a volume at
// DATA_DIR, so a deploy fails (and the running version stays up) instead of starting with an empty database.
if (process.env.RAILWAY_ENVIRONMENT_NAME && !process.env.ALLOW_NO_VOLUME) {
  const vol = process.env.RAILWAY_VOLUME_MOUNT_PATH;
  if (!vol || path.resolve(vol) !== DATA_DIR) {
    console.error(`No Railway volume at ${DATA_DIR} (volume: ${vol || 'none'}). Add a volume mounted at ${DATA_DIR}, or customers, payments and settings are lost on every deploy.`);
    process.exit(1);
  }
}
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
for (const d of [DATA_DIR, UPLOADS_DIR, BACKUP_DIR, path.join(DATA_DIR, 'tmp')]) fs.mkdirSync(d, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');

// Migrations: every .sql file in src/migrations, applied once, in name order.
db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
const migDir = path.join(__dirname, 'migrations');
const applied = new Set(db.prepare('SELECT name FROM migrations').all().map((r) => r.name));
for (const file of fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  if (applied.has(file)) continue;
  db.exec('BEGIN');
  try {
    db.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
    db.prepare('INSERT INTO migrations (name, applied_at) VALUES (?, ?)').run(file, new Date().toISOString());
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const stmts = new Map();
function q(sql) {
  let s = stmts.get(sql);
  if (!s) {
    s = db.prepare(sql);
    if (stmts.size < 500) stmts.set(sql, s);
  }
  return s;
}
const one = (sql, ...p) => q(sql).get(...p);
const all = (sql, ...p) => q(sql).all(...p);
const run = (sql, ...p) => q(sql).run(...p);

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

// Settings are read on every page, so keep them in memory.
const DEFAULT_SETTINGS = {
  business_name: 'Chakra Crackers',
  business_place: 'SIVAKASI',
  phone: '+91 9080939150',
  email: 'chakracrackers@gmail.com',
  website: 'www.chakracrackers.com',
  whatsapp: '919080939150',
  upi_id: '',
  payee_name: 'Chakra Crackers',
  qr_path: '',
  logo_path: '',
  mark_path: '',
  side_path: '',
  alert_email: 'chakracrackers@gmail.com',
  reg_start: '51',
  benefits: '1 month cash bonus\nFree shipping\n80% discount on price list',
  slip_remarks: '10 Month Scheme. Delivery free until pickup location.',
  slip_footer: 'This is a computer generated chit billing slip and does not require signature.',
  wa_reminder:
    'Hi {name}, your Chakra Diwali Fund installment of {amount} (Month {month_no} of {months}) was due on {due}. Paid so far {paid}, pending {pending}. Pay here: {link}',
  wa_receipt:
    'Hi {name}, we received your Diwali Fund payment of {amount} for {reg_no}. Paid {paid_months} of {months} months. Receipt: {link}',
  wa_password: 'Hi {name}, your Chakra Diwali Fund login: mobile {phone}, temporary password {password}. Log in at {link} and change it from Profile.',
  wa_slip: 'Hi {name}, here is your Chakra Diwali Fund billing slip for {reg_no}: {link}',
  wa_delivery: 'Hi {name}, your Chakra Diwali Fund crackers ({reg_no}) are {stage}. {note} Track here: {link}',
};
let settingsCache = null;
function settings() {
  if (!settingsCache) {
    settingsCache = { ...DEFAULT_SETTINGS };
    for (const r of all('SELECT key, value FROM settings')) settingsCache[r.key] = r.value ?? '';
  }
  return settingsCache;
}
function setSetting(key, value) {
  run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value ?? '');
  settingsCache = null;
}

module.exports = { db, one, all, run, tx, settings, setSetting, DEFAULT_SETTINGS, DATA_DIR, UPLOADS_DIR, BACKUP_DIR };
