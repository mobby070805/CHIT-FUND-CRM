-- Delivery tracking for fully paid chits: NULL (not started) | packed | shipped | delivered.
ALTER TABLE chits ADD COLUMN delivery_stage TEXT;
ALTER TABLE chits ADD COLUMN delivery_note TEXT;
ALTER TABLE chits ADD COLUMN delivery_at TEXT;
CREATE INDEX chits_delivery ON chits(delivery_stage);

-- Every reminder sent (automatic email or WhatsApp opened by an admin).
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY,
  chit_id INTEGER NOT NULL REFERENCES chits(id),
  channel TEXT NOT NULL,          -- email | whatsapp
  kind TEXT NOT NULL,             -- before3 | due | after2 | manual
  month TEXT,
  ok INTEGER NOT NULL DEFAULT 1,  -- 0 when the email failed to send
  admin_id INTEGER REFERENCES admins(id),
  sent_at TEXT NOT NULL
);
CREATE INDEX reminders_sent ON reminders(sent_at);
CREATE INDEX reminders_chit ON reminders(chit_id);

-- Keep the WhatsApp reminders admins already sent.
INSERT INTO reminders (chit_id, channel, kind, sent_at)
  SELECT id, 'whatsapp', 'manual', reminded_at FROM chits WHERE reminded_at IS NOT NULL;
INSERT INTO reminders (chit_id, channel, kind, month, sent_at)
  SELECT chit_id, 'email', kind, month, sent_at FROM reminder_log;
