CREATE TABLE admins (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT,
  address TEXT,
  city TEXT,
  pincode TEXT,
  password_hash TEXT,
  email_reminders INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  year INTEGER NOT NULL,
  end_month TEXT NOT NULL,
  due_day INTEGER NOT NULL DEFAULT 5,
  grace_days INTEGER NOT NULL DEFAULT 0,
  min_months INTEGER NOT NULL DEFAULT 1,
  joining_open INTEGER NOT NULL DEFAULT 0,
  terms TEXT,
  missed_text TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE season_amounts (
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL,
  PRIMARY KEY (season_id, amount)
);

CREATE TABLE chits (
  id INTEGER PRIMARY KEY,
  reg_no TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  monthly_amount INTEGER NOT NULL,
  months INTEGER NOT NULL,
  start_month TEXT NOT NULL,
  end_month TEXT NOT NULL,
  bonus_amount INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  remarks TEXT,
  joined_on TEXT NOT NULL,
  reminded_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX chits_customer ON chits(customer_id);
CREATE INDEX chits_status ON chits(status);
CREATE INDEX chits_joined ON chits(joined_on);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  chit_id INTEGER NOT NULL REFERENCES chits(id),
  months_count INTEGER NOT NULL,
  amount INTEGER NOT NULL,
  method TEXT NOT NULL,
  utr TEXT,
  note TEXT,
  screenshot_path TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  reject_reason TEXT,
  reviewed_by INTEGER REFERENCES admins(id),
  reviewed_at TEXT,
  created_by TEXT NOT NULL DEFAULT 'customer',
  created_at TEXT NOT NULL
);
CREATE INDEX payments_chit ON payments(chit_id);
CREATE INDEX payments_status ON payments(status);
CREATE INDEX payments_utr ON payments(utr);
CREATE INDEX payments_reviewed ON payments(reviewed_at);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE reminder_log (
  chit_id INTEGER NOT NULL,
  month TEXT NOT NULL,
  kind TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  PRIMARY KEY (chit_id, month, kind)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
