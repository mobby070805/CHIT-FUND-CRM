-- Each season has its own plans (e.g. 10 months from Dec, 9 months from Jan), each with its own
-- first installment month, last date to join and monthly amounts. A plan ends in the season's last month.
-- seasons.join_until and season_amounts are kept in step with the plans (latest date, all amounts).
CREATE TABLE season_plans (
  id INTEGER PRIMARY KEY,
  season_id INTEGER NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  start_month TEXT NOT NULL,
  join_until TEXT NOT NULL,
  amounts TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (season_id, start_month)
);
-- Existing seasons get one plan, starting the month the season was created.
INSERT INTO season_plans (season_id, start_month, join_until, amounts, created_at)
SELECT s.id, min(substr(s.created_at, 1, 7), s.end_month), COALESCE(s.join_until, date(s.end_month || '-01', '+1 month', '-1 day')),
  COALESCE((SELECT group_concat(amount, ',') FROM (SELECT amount FROM season_amounts WHERE season_id = s.id ORDER BY amount)), '500'), s.created_at
FROM seasons s;
