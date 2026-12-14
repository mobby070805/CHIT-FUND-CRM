-- Last date customers can join a season. Replaces min_months (kept, but no longer used).
ALTER TABLE seasons ADD COLUMN join_until TEXT;
UPDATE seasons SET join_until = date(end_month || '-01', '-' || (max(min_months, 1) - 1) || ' months', '+1 month', '-1 day');
