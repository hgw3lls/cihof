import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appliesOn, cameDue, cleanRule, describeRule, isDue, isPast, loadSchedule, nextShutdown, ruleProblem, scheduleProblem } from '../src/schedule.mjs';

/**
 * Scheduled shutdowns: the PC turns itself off properly before the power is
 * switched off at the breakers. A shutdown at the wrong time empties the
 * gallery; a missed one risks the disk. Both are tested here.
 */

const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min, 0, 0);

test('every kind of shutdown is accepted at any minute of the day', () => {
  assert.equal(ruleProblem({ time: '00:00', repeat: 'daily' }), null);
  assert.equal(ruleProblem({ time: '13:47', repeat: 'daily' }), null);
  assert.equal(ruleProblem({ time: '23:59', repeat: 'weekly', days: [0, 6] }), null);
  assert.equal(ruleProblem({ time: '17:30', repeat: 'monthly', days: [1, 15, 'last'] }), null);
  assert.equal(ruleProblem({ time: '14:00', repeat: 'dates', dates: ['12-24', '2027-07-03', '02-29'] }), null);
});

test('a damaged shutdown is refused with a reason', () => {
  assert.ok(ruleProblem({ time: '24:00', repeat: 'daily' }));
  assert.ok(ruleProblem({ time: '6:00', repeat: 'daily' }), 'two-digit hours');
  assert.ok(ruleProblem({ time: '18:00', repeat: 'hourly' }));
  assert.ok(ruleProblem({ time: '18:00', repeat: 'weekly', days: [] }));
  assert.ok(ruleProblem({ time: '18:00', repeat: 'weekly', days: [7] }));
  assert.ok(ruleProblem({ time: '18:00', repeat: 'monthly', days: [0] }));
  assert.ok(ruleProblem({ time: '18:00', repeat: 'dates', dates: ['02-30'] }));
  assert.ok(ruleProblem({ time: '18:00', repeat: 'dates', dates: ['2027-02-29'] }), 'not a leap year');
  assert.ok(ruleProblem({ time: '18:00', repeat: 'dates', dates: [] }));
  assert.ok(scheduleProblem('18:00'));
  assert.match(scheduleProblem([{ time: '18:00', repeat: 'daily' }, { time: 'x', repeat: 'daily' }]), /^Shutdown 2:/);
});

test('a damaged settings file loses only the damaged shutdowns', () => {
  assert.deepEqual(loadSchedule(undefined), []);
  assert.deepEqual(loadSchedule([{ time: '18:00', repeat: 'daily', extra: 1 }, { time: 'soon' }]), [{ time: '18:00', repeat: 'daily' }]);
});

test('days are kept sorted and once each', () => {
  assert.deepEqual(cleanRule({ time: '18:00', repeat: 'monthly', days: ['last', 15, 1, 15] }).days, [1, 15, 'last']);
  assert.deepEqual(cleanRule({ time: '18:00', repeat: 'dates', dates: ['2027-07-03', '12-24', '01-01'] }).dates, ['01-01', '2027-07-03', '12-24']);
});

test('weekly shutdowns fall on their days of the week', () => {
  const weekdays = { time: '18:00', repeat: 'weekly', days: [1, 2, 3, 4, 5] };
  assert.equal(appliesOn(weekdays, at(2026, 11, 30)), true, 'Monday');
  assert.equal(appliesOn(weekdays, at(2026, 11, 29)), false, 'Sunday');
});

test('monthly shutdowns: chosen days, the last day, and a day a month lacks is skipped', () => {
  const rule = { time: '18:00', repeat: 'monthly', days: [31, 'last'] };
  assert.equal(appliesOn(rule, at(2027, 1, 31)), true);
  assert.equal(appliesOn(rule, at(2027, 2, 28)), true, 'last day of February');
  assert.equal(appliesOn({ time: '18:00', repeat: 'monthly', days: [31] }, at(2027, 4, 30)), false);
  assert.equal(appliesOn(rule, at(2027, 4, 30)), true, 'last day of April');
});

test('dates: every year, or one year only', () => {
  const rule = { time: '14:00', repeat: 'dates', dates: ['12-24', '2027-07-03'] };
  assert.equal(appliesOn(rule, at(2026, 12, 24)), true);
  assert.equal(appliesOn(rule, at(2031, 12, 24)), true);
  assert.equal(appliesOn(rule, at(2027, 7, 3)), true);
  assert.equal(appliesOn(rule, at(2028, 7, 3)), false);
  assert.equal(isPast({ time: '14:00', repeat: 'dates', dates: ['2025-07-03'] }, at(2026, 1, 1)), true);
  assert.equal(isPast(rule, at(2030, 1, 1)), false, 'an every-year date never passes');
});

test('a shutdown is due only in its own minute', () => {
  const rules = [{ time: '18:00', repeat: 'daily' }];
  assert.equal(isDue(rules, at(2026, 11, 30, 18, 0)), true);
  assert.equal(isDue(rules, at(2026, 11, 30, 18, 1)), false);
  assert.equal(isDue(rules, at(2026, 11, 30, 17, 59)), false);
});

test('a check that runs late still finds a shutdown in the minutes it skipped, but not one long past', () => {
  const rules = [{ time: '18:00', repeat: 'daily' }];
  assert.equal(cameDue(rules, at(2026, 11, 30, 17, 59), at(2026, 11, 30, 18, 2)), true);
  assert.equal(cameDue(rules, at(2026, 11, 30, 18, 0), at(2026, 11, 30, 18, 1)), false, 'not twice for the same minute');
  assert.equal(cameDue(rules, at(2026, 11, 30, 12, 0), at(2026, 11, 30, 19, 0)), false, 'asleep for hours: not done late');
  assert.equal(cameDue([], at(2026, 11, 30, 17, 59), at(2026, 11, 30, 18, 0)), false);
});

test('the next shutdown, across rules, months and years', () => {
  const rules = [
    { time: '18:00', repeat: 'weekly', days: [1, 2, 3, 4, 5] },
    { time: '16:00', repeat: 'dates', dates: ['12-24'] },
  ];
  assert.deepEqual(nextShutdown(rules, at(2026, 11, 30, 12, 0)), at(2026, 11, 30, 18, 0));
  assert.deepEqual(nextShutdown(rules, at(2026, 11, 30, 18, 0)), at(2026, 12, 1, 18, 0), 'not the minute it is now');
  assert.deepEqual(nextShutdown(rules, at(2026, 12, 24, 9, 0)), at(2026, 12, 24, 16, 0), 'the earlier of two that day');
  assert.deepEqual(nextShutdown([{ time: '09:00', repeat: 'dates', dates: ['2028-03-01'] }], at(2026, 11, 30)), at(2028, 3, 1, 9, 0));
  assert.equal(nextShutdown([{ time: '09:00', repeat: 'dates', dates: ['2025-03-01'] }], at(2026, 11, 30)), null);
  assert.equal(nextShutdown([], at(2026, 11, 30)), null);
});

test('each shutdown reads in words', () => {
  assert.equal(describeRule({ time: '18:00', repeat: 'daily' }), 'Every day at 18:00');
  assert.equal(describeRule({ time: '18:00', repeat: 'weekly', days: [1, 2, 3, 4, 5] }), 'Weekdays (Monday to Friday) at 18:00');
  assert.equal(describeRule({ time: '18:00', repeat: 'weekly', days: [2, 4] }), 'Every Tuesday and Thursday at 18:00');
  assert.equal(describeRule({ time: '16:00', repeat: 'monthly', days: [1, 22, 'last'] }), 'On the 1st, 22nd and last day of every month at 16:00');
  assert.equal(describeRule({ time: '14:00', repeat: 'dates', dates: ['12-24', '2027-07-03'] }), '24 December every year and 3 July 2027, at 14:00');
});
