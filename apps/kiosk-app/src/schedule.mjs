/**
 * Scheduled shutdowns of the display's PC.
 *
 * The museum switches the power off at the breakers after closing. A PC that
 * loses its power while running can damage its disk or the app's files, so
 * staff set the times the PC shuts itself down properly first. Each shutdown
 * is a rule: a time of day and which days it applies to.
 *
 *   { time: '18:00', repeat: 'daily' }
 *   { time: '17:30', repeat: 'weekly', days: [1, 2, 3, 4, 5] }   0 Sunday … 6 Saturday
 *   { time: '16:00', repeat: 'monthly', days: [1, 15, 'last'] }  'last': the month's last day
 *   { time: '14:00', repeat: 'dates', dates: ['12-24', '2027-07-03'] }
 *                    'MM-DD' every year on that day; 'YYYY-MM-DD' on that day only
 *
 * Everything here is pure, so it is tested without Electron; main.mjs only
 * asks, once in a while, which shutdowns have come due.
 */

export const repeats = Object.freeze(['daily', 'weekly', 'monthly', 'dates']);
export const weekdayNames = Object.freeze(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']);
export const monthNames = Object.freeze(['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']);
/** More than this many rules is a mistake, not a schedule. */
export const maxRules = 50;
const maxDates = 120;

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;
const datePattern = /^(?:(\d{4})-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const pad = (n) => String(n).padStart(2, '0');

/** Whether a month and day can exist (29 February can, in leap years). */
function dayExists(month, day, year = 2024) {
  return day <= new Date(year, month, 0).getDate();
}

/** Why a time of day cannot be used, or null. HH:MM, 24-hour clock. */
export function timeProblem(time) {
  return typeof time === 'string' && timePattern.test(time) ? null : 'Use a time like 18:00 (24-hour clock).';
}

/** Why one shutdown rule cannot be saved, or null. The admin panel shows the reason. */
export function ruleProblem(rule) {
  if (!rule || typeof rule !== 'object') return 'Not a shutdown.';
  const time = timeProblem(rule.time);
  if (time) return time;
  if (!repeats.includes(rule.repeat)) return `Choose how it repeats: ${repeats.join(', ')}.`;
  if (rule.repeat === 'weekly') {
    if (!Array.isArray(rule.days) || rule.days.length === 0) return 'Choose at least one day of the week.';
    if (!rule.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)) return 'Days of the week are 0 (Sunday) to 6 (Saturday).';
  }
  if (rule.repeat === 'monthly') {
    if (!Array.isArray(rule.days) || rule.days.length === 0) return 'Choose at least one day of the month.';
    if (!rule.days.every((day) => day === 'last' || (Number.isInteger(day) && day >= 1 && day <= 31))) return 'Days of the month are 1 to 31, or the last day.';
  }
  if (rule.repeat === 'dates') {
    if (!Array.isArray(rule.dates) || rule.dates.length === 0) return 'Choose at least one date.';
    if (rule.dates.length > maxDates) return `At most ${maxDates} dates in one shutdown.`;
    for (const date of rule.dates) {
      const match = typeof date === 'string' ? datePattern.exec(date) : null;
      if (!match || !dayExists(Number(match[2]), Number(match[3]), match[1] ? Number(match[1]) : 2024)) return `${date} is not a date.`;
    }
  }
  return null;
}

/** Why a whole schedule cannot be saved, or null. */
export function scheduleProblem(rules) {
  if (!Array.isArray(rules)) return 'Not a list of shutdowns.';
  if (rules.length > maxRules) return `At most ${maxRules} shutdowns.`;
  for (const [index, rule] of rules.entries()) {
    const problem = ruleProblem(rule);
    if (problem) return `Shutdown ${index + 1}: ${problem}`;
  }
  return null;
}

/** A rule as it is kept: only its own fields, days sorted and without repeats. */
export function cleanRule(rule) {
  const sortDays = (days) => [...new Set(days)].sort((a, b) => (a === 'last' ? 32 : a) - (b === 'last' ? 32 : b));
  const base = { time: rule.time, repeat: rule.repeat };
  if (rule.repeat === 'weekly' || rule.repeat === 'monthly') return { ...base, days: sortDays(rule.days) };
  if (rule.repeat === 'dates') return { ...base, dates: [...new Set(rule.dates)].sort((a, b) => a.slice(-5).localeCompare(b.slice(-5)) || a.localeCompare(b)) };
  return base;
}

/** The schedule as it may be stored: anything damaged is dropped, never guessed at. */
export function loadSchedule(stored) {
  if (!Array.isArray(stored)) return [];
  return stored.filter((rule) => ruleProblem(rule) === null).slice(0, maxRules).map(cleanRule);
}

/** Whether a rule applies on the local calendar day of `date`. */
export function appliesOn(rule, date) {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (rule.repeat === 'daily') return true;
  if (rule.repeat === 'weekly') return rule.days.includes(date.getDay());
  if (rule.repeat === 'monthly') {
    const last = new Date(year, month, 0).getDate();
    return rule.days.includes(day) || (day === last && rule.days.includes('last'));
  }
  if (rule.repeat === 'dates') {
    const md = `${pad(month)}-${pad(day)}`;
    return rule.dates.includes(md) || rule.dates.includes(`${year}-${md}`);
  }
  return false;
}

/** Whether any rule asks for a shutdown in the local minute that holds `date`. */
export function isDue(rules, date) {
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return rules.some((rule) => rule.time === time && appliesOn(rule, date));
}

/**
 * Whether a shutdown came due in the minutes after `since`, up to and
 * including the minute of `now`. Checked every few seconds; looking back
 * over the whole gap means a busy moment never skips a minute. A gap of
 * more than a few minutes (the PC was asleep, or the clock was changed) is
 * not looked through: a shutdown long past is not done late.
 */
export function cameDue(rules, since, now, { lookBackMinutes = 5 } = {}) {
  if (rules.length === 0) return false;
  const minute = (time) => Math.floor(time / 60_000);
  const from = Math.max(minute(since.getTime()) + 1, minute(now.getTime()) - lookBackMinutes);
  for (let m = from; m <= minute(now.getTime()); m += 1) {
    if (isDue(rules, new Date(m * 60_000))) return true;
  }
  return false;
}

/** The next shutdown after `now`, or null if none is scheduled within the next few years. */
export function nextShutdown(rules, now = new Date(), { days = 3 * 366 } = {}) {
  if (rules.length === 0) return null;
  for (let offset = 0; offset <= days; offset += 1) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const times = rules.filter((rule) => appliesOn(rule, day)).map((rule) => rule.time).sort();
    for (const time of times) {
      const [hours, minutes] = time.split(':').map(Number);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes, 0, 0);
      if (at > now) return at;
    }
  }
  return null;
}

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

/** One date of a 'dates' rule in words: "24 December every year", or "3 July 2027". */
export function describeDate(date) {
  const [, year, month, day] = datePattern.exec(date);
  return `${Number(day)} ${monthNames[Number(month) - 1]}${year ? ` ${year}` : ' every year'}`;
}

/** A rule in words, for the admin panel. */
export function describeRule(rule) {
  if (rule.repeat === 'daily') return `Every day at ${rule.time}`;
  if (rule.repeat === 'weekly') {
    const days = rule.days;
    if (days.length === 7) return `Every day at ${rule.time}`;
    if (days.join() === '1,2,3,4,5') return `Weekdays (Monday to Friday) at ${rule.time}`;
    if (days.join() === '0,6') return `Weekends at ${rule.time}`;
    return `Every ${list(days.map((day) => weekdayNames[day]))} at ${rule.time}`;
  }
  if (rule.repeat === 'monthly') {
    const days = rule.days.map((day) => (day === 'last' ? 'last day' : ordinal(day)));
    return `On the ${list(days)} of every month at ${rule.time}`;
  }
  return `${list(rule.dates.map(describeDate))}, at ${rule.time}`;
}

/** Whether a 'dates' rule has only one-off dates, all of them before `now`'s day. */
export function isPast(rule, now = new Date()) {
  if (rule.repeat !== 'dates') return false;
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return rule.dates.every((date) => date.length === 10 && date < today);
}

/** The next shutdown in words: "Monday 1 December at 18:00". */
export function describeWhen(at) {
  return `${weekdayNames[at.getDay()]} ${at.getDate()} ${monthNames[at.getMonth()]} ${at.getFullYear()} at ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}
