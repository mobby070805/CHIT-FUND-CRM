-- What customers did, shown under the bell in the admin panel.
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,               -- joined | paid
  chit_id INTEGER NOT NULL REFERENCES chits(id),
  payment_id INTEGER REFERENCES payments(id),
  created_at TEXT NOT NULL
);
ALTER TABLE admins ADD COLUMN seen_notification INTEGER NOT NULL DEFAULT 0;

-- Start with what has already happened (imported registrations left out).
INSERT INTO notifications (kind, chit_id, payment_id, created_at)
  SELECT * FROM (
    SELECT 'joined' AS kind, ch.id, NULL AS payment_id, ch.created_at FROM chits ch JOIN customers cu ON cu.id = ch.customer_id
      WHERE cu.password_hash IS NOT NULL AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.chit_id = ch.id AND p.method = 'imported')
    UNION ALL
    SELECT 'paid', chit_id, id, created_at FROM payments WHERE created_by = 'customer'
  ) ORDER BY created_at, kind;
