-- When a customer last logged in; empty = never, so the shop can safely make them a new password.
ALTER TABLE customers ADD COLUMN last_login_at TEXT;
UPDATE customers SET last_login_at = datetime('now', '+330 minutes') WHERE id IN (SELECT user_id FROM sessions WHERE kind = 'customer');
