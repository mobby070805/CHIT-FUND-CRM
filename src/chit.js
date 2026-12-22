// Pure chit and date logic. No database access here, so it is easy to test.
// All dates are India time (IST, UTC+5:30), held as 'YYYY-MM-DD' and months as 'YYYY-MM'.

const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const istNow = () => new Date(Date.now() + IST_OFFSET_MS); // read with getUTC* only
const today = () => istNow().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
const nowStamp = () => istNow().toISOString().slice(0, 19).replace('T', ' ');

function parseMonth(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return { y, m };
}

function addMonths(ym, n) {
  const { y, m } = parseMonth(ym);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

// Number of months from a to b, both included. Dec 2026 → Sep 2027 = 10.
function monthCount(a, b) {
  const A = parseMonth(a);
  const B = parseMonth(b);
  return B.y * 12 + B.m - (A.y * 12 + A.m) + 1;
}

const isMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(s));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) && !Number.isNaN(Date.parse(s));

// "DEC'26"
function shortLabel(ym) {
  const { y, m } = parseMonth(ym);
  return `${MONTHS[m - 1].slice(0, 3).toUpperCase()}'${String(y).slice(2)}`;
}
// "December 2026"
function longLabel(ym) {
  const { y, m } = parseMonth(ym);
  return `${MONTHS[m - 1]} ${y}`;
}

// Accepts 2026-12, DEC'26, Dec 2026, December 2026, 12/2026.
function parseMonthInput(s) {
  const v = String(s || '').trim();
  if (isMonth(v)) return v;
  let mm = v.match(/^(\d{1,2})[/-](\d{4})$/);
  if (mm && +mm[1] >= 1 && +mm[1] <= 12) return `${mm[2]}-${mm[1].padStart(2, '0')}`;
  mm = v.match(/^([A-Za-z]{3,9})\s*['’ -]?\s*(\d{2}|\d{4})$/);
  if (mm) {
    const i = MONTHS.findIndex((n) => n.slice(0, 3).toLowerCase() === mm[1].slice(0, 3).toLowerCase());
    if (i >= 0) {
      const y = mm[2].length === 2 ? 2000 + Number(mm[2]) : Number(mm[2]);
      return `${y}-${String(i + 1).padStart(2, '0')}`;
    }
  }
  return null;
}

// Accepts 2026-12-05, 05-12-2026, 05/12/2026, 5.12.26 (day first, as written in India).
function parseDateInput(s) {
  const v = String(s || '').trim();
  let y, m, d;
  let mm = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (mm) [, y, m, d] = mm;
  else if ((mm = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) [, d, m, y] = mm;
  else return null;
  if (String(y).length === 2) y = 2000 + Number(y);
  const out = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  // Real calendar days only (no 31 February).
  return isDate(out) && new Date(`${out}T00:00:00Z`).toISOString().slice(0, 10) === out ? out : null;
}

function dueDateOf(ym, dueDay) {
  const { y, m } = parseMonth(ym);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(Math.min(dueDay, lastDay)).padStart(2, '0')}`;
}

function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

// How many months a customer joining in joinMonth pays in this season.
const monthsForJoin = (season, joinMonth) => monthCount(joinMonth, season.end_month);

// Customers can join up to and including the season's last date to join.
const canJoin = (season, onDate = today()) => (!season.join_until || onDate <= season.join_until) && monthsForJoin(season, onDate.slice(0, 7)) >= 1;

// A plan runs from its first installment month to the season's last month (Dec → Sep = 10 months).
const planMonths = (plan, season) => monthCount(plan.start_month, season.end_month);
// Customers can join a plan up to and including its last date to join.
const planOpen = (plan, onDate = today()) => onDate <= plan.join_until;
// "400, 500 600" → [400, 500, 600]: whole rupees, no repeats, smallest first.
const parseAmounts = (s) => [...new Set(String(s || '').split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);

function totals(amount, months, bonus = amount) {
  return { pay: amount * months, bonus, total: amount * months + bonus };
}

// Registration number: CHIT{seasonYear}{first letter of join month}{4-digit sequence}.
// The sequence runs per season year: the first number from startFrom (the shop's first number,
// e.g. 51 → 0051) that no registration has. The letter does not matter: D0051 and J0051 both use 51.
function nextRegNo(seasonYear, joinMonth, existingRegNos, startFrom = 1) {
  const prefix = `CHIT${seasonYear}`;
  const used = new Set();
  for (const r of existingRegNos) {
    const m = r.startsWith(prefix) && r.slice(prefix.length).match(/^[A-Z]*(\d+)$/);
    if (m) used.add(Number(m[1]));
  }
  let n = Math.max(1, Math.floor(Number(startFrom)) || 1);
  while (used.has(n)) n++;
  const letter = MONTHS[parseMonth(joinMonth).m - 1][0];
  return `${prefix}${letter}${String(n).padStart(4, '0')}`;
}

/**
 * Where a chit stands today.
 * chit: { months, monthly_amount, bonus_amount, start_month, joined_on }
 * counts: { approved, pending } months covered by approved / pending payments
 * season: { due_day, grace_days }
 */
function summarize(chit, counts, season, onDate = today()) {
  const months = chit.months;
  const amt = chit.monthly_amount;
  const paid = Math.min(counts.approved || 0, months);
  const verifying = Math.min(counts.pending || 0, months - paid);
  const grace = season.grace_days || 0;
  const rows = [];
  let overdue = 0;
  let next = null;

  for (let i = 0; i < months; i++) {
    const month = addMonths(chit.start_month, i);
    let due = dueDateOf(month, season.due_day);
    // The first installment is due on the joining day if they join after the month's due day.
    if (i === 0 && chit.joined_on && chit.joined_on > due) due = chit.joined_on;
    let status;
    if (i < paid) status = 'paid';
    else if (i < paid + verifying) status = 'verifying';
    else if (onDate > addDays(due, grace)) status = 'overdue';
    else if (month <= onDate.slice(0, 7)) status = 'due';
    else status = 'upcoming';
    if (status === 'overdue') overdue++;
    if (!next && ['overdue', 'due', 'upcoming'].includes(status)) next = { index: i + 1, month, due, status, amount: amt };
    rows.push({ index: i + 1, month, due, status });
  }

  const t = totals(amt, months, chit.bonus_amount);
  return {
    months,
    paid,
    verifying,
    pendingMonths: months - paid,
    paidAmount: paid * amt,
    pendingAmount: (months - paid) * amt,
    bonus: t.bonus,
    total: t.total,
    percent: Math.round((paid * 100) / months),
    overdue,
    overdueAmount: overdue * amt,
    next,
    daysToNext: next ? daysBetween(onDate, next.due) : null,
    payable: Math.min(3, months - paid - verifying),
    complete: paid >= months,
    rows,
  };
}

module.exports = {
  planMonths,
  planOpen,
  parseAmounts,
  MONTHS,
  istNow,
  today,
  thisMonth,
  nowStamp,
  addMonths,
  monthCount,
  isMonth,
  isDate,
  shortLabel,
  longLabel,
  parseMonthInput,
  parseDateInput,
  dueDateOf,
  addDays,
  daysBetween,
  monthsForJoin, canJoin,
  totals,
  nextRegNo,
  summarize,
};
