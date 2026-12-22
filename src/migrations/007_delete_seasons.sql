-- Deleted seasons are hidden, not erased (old deleted registrations still point to them).
ALTER TABLE seasons ADD COLUMN deleted_at TEXT;
