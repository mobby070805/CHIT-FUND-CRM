const test = require('node:test');
const assert = require('node:assert/strict');
const c = require('../src/chit');

const season = { end_month: '2027-09', due_day: 5, grace_days: 0 };

test('months run from the join month to the season end month', () => {
  assert.equal(c.monthsForJoin(season, '2026-12'), 10);
  assert.equal(c.monthsForJoin(season, '2027-01'), 9);
  assert.equal(c.monthsForJoin(season, '2027-09'), 1);
});

test('totals match the live WordPress data', () => {
  assert.deepEqual(c.totals(500, 10), { pay: 5000, bonus: 500, total: 5500 });
  assert.equal(c.totals(400, 10).total, 4400);
  assert.equal(c.totals(1000, 10).total, 11000);
  assert.equal(c.totals(500, 9).total, 5000);
});

test('month labels and parsing', () => {
  assert.equal(c.shortLabel('2026-12'), "DEC'26");
  assert.equal(c.longLabel('2027-04'), 'April 2027');
  assert.equal(c.parseMonthInput("DEC'26"), '2026-12');
  assert.equal(c.parseMonthInput('Sep 2027'), '2027-09');
  assert.equal(c.parseMonthInput('12/2026'), '2026-12');
  assert.equal(c.parseMonthInput('2027-03'), '2027-03');
  assert.equal(c.parseMonthInput('nonsense'), null);
  assert.equal(c.addMonths('2026-12', 1), '2027-01');
  assert.equal(c.dueDateOf('2027-02', 31), '2027-02-28');
});

test('registration numbers continue the season sequence', () => {
  const existing = ['CHIT2027D0056', 'CHIT2027D0057', 'CHIT2026J0095'];
  assert.equal(c.nextRegNo(2027, '2026-12', existing, 56), 'CHIT2027D0058');
  assert.equal(c.nextRegNo(2027, '2027-01', existing, 56), 'CHIT2027J0058');
  assert.equal(c.nextRegNo(2028, '2027-11', existing), 'CHIT2028N0001');
});

test('registration numbers start from the shop first number', () => {
  assert.equal(c.nextRegNo(2027, '2026-10', [], 51), 'CHIT2027O0051');
  assert.equal(c.nextRegNo(2027, '2026-12', ['CHIT2027D0003'], 51), 'CHIT2027D0051');
  assert.equal(c.nextRegNo(2027, '2026-12', ['CHIT2027D0051', 'CHIT2027O0052'], 51), 'CHIT2027D0053');
  // A lower start number is used even when higher numbers exist; taken numbers are skipped.
  assert.equal(c.nextRegNo(2027, '2026-12', ['CHIT2027D0073', 'CHIT2027D0006'], 5), 'CHIT2027D0005');
  assert.equal(c.nextRegNo(2027, '2026-12', ['CHIT2027D0005', 'CHIT2027J0006', 'CHIT2027D0073'], 5), 'CHIT2027D0007');
  assert.equal(c.nextRegNo(2027, '2026-12', ['CHIT2027D0005-deleted-5'], 5), 'CHIT2027D0005');
});

const chit = { months: 10, monthly_amount: 1000, bonus_amount: 1000, start_month: '2026-12', joined_on: '2026-12-02' };

test('paid and pending counts', () => {
  const s = c.summarize(chit, { approved: 4, pending: 0 }, season, '2027-04-02');
  assert.equal(s.paid, 4);
  assert.equal(s.pendingMonths, 6);
  assert.equal(s.paidAmount, 4000);
  assert.equal(s.pendingAmount, 6000);
  assert.equal(s.total, 11000);
  assert.equal(s.percent, 40);
  assert.equal(s.next.month, '2027-04');
  assert.equal(s.next.status, 'due');
  assert.equal(s.daysToNext, 3);
  assert.equal(s.overdue, 0);
  assert.equal(s.payable, 3);
});

test('overdue months after the due date', () => {
  const s = c.summarize(chit, { approved: 2, pending: 0 }, season, '2027-03-06');
  // Feb (due 5 Feb) and Mar (due 5 Mar) are both overdue on 6 Mar.
  assert.equal(s.overdue, 2);
  assert.equal(s.overdueAmount, 2000);
  assert.equal(s.rows[2].status, 'overdue');
  assert.equal(s.rows[4].status, 'upcoming');
  const withGrace = c.summarize(chit, { approved: 2, pending: 0 }, { ...season, grace_days: 3 }, '2027-03-06');
  assert.equal(withGrace.overdue, 1);
});

test('pending verification months are not overdue and limit what can be paid', () => {
  const s = c.summarize(chit, { approved: 2, pending: 2 }, season, '2027-03-06');
  assert.equal(s.verifying, 2);
  assert.equal(s.overdue, 0);
  assert.equal(s.rows[2].status, 'verifying');
  assert.equal(s.payable, 3);
  const nearEnd = c.summarize(chit, { approved: 8, pending: 1 }, season, '2027-08-01');
  assert.equal(nearEnd.payable, 1);
});

test('joining is open up to and including the last date to join', () => {
  const s = { end_month: '2027-09', join_until: '2027-07-31' };
  assert.equal(c.canJoin(s, '2027-07-31'), true);
  assert.equal(c.canJoin(s, '2027-08-01'), false);
  assert.equal(c.canJoin({ end_month: '2027-09' }, '2027-10-01'), false);
});

test('first installment is due on the joining day when joining after the due day', () => {
  const late = { ...chit, joined_on: '2026-12-20' };
  assert.equal(c.summarize(late, { approved: 0 }, season, '2026-12-20').rows[0].status, 'due');
  assert.equal(c.summarize(late, { approved: 0 }, season, '2026-12-21').rows[0].status, 'overdue');
});

test('a fully paid chit is complete', () => {
  const s = c.summarize(chit, { approved: 10 }, season, '2027-10-01');
  assert.equal(s.complete, true);
  assert.equal(s.next, null);
  assert.equal(s.payable, 0);
});

test('a plan runs from its first month to the season end, and closes after its last date to join', () => {
  const season = { end_month: '2027-09' };
  assert.equal(c.planMonths({ start_month: '2026-12' }, season), 10);
  assert.equal(c.planMonths({ start_month: '2027-01' }, season), 9);
  assert.equal(c.planOpen({ join_until: '2026-12-31' }, '2026-12-31'), true);
  assert.equal(c.planOpen({ join_until: '2026-12-31' }, '2027-01-01'), false);
  assert.deepEqual(c.parseAmounts('500, 400 3000,,500 x'), [400, 500, 3000]);
});

test('payment dates are read day first, and impossible dates are refused', () => {
  assert.equal(c.parseDateInput('2026-12-05'), '2026-12-05');
  assert.equal(c.parseDateInput('05-12-2026'), '2026-12-05');
  assert.equal(c.parseDateInput('5/1/27'), '2027-01-05');
  assert.equal(c.parseDateInput('31-02-2026'), null);
  assert.equal(c.parseDateInput('soon'), null);
});
