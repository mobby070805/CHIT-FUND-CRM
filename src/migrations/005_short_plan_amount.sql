-- Plans shorter than short_below_months start from short_min_amount (e.g. under 10 months: from 500). Both empty = every amount on every plan.
ALTER TABLE seasons ADD COLUMN short_below_months INTEGER;
ALTER TABLE seasons ADD COLUMN short_min_amount INTEGER;
