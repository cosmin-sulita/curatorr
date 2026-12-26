// The evening clock: picks, groups and the daily shuffle turn over at 4 am, not midnight.

export const DAY = 24 * 60 * 60 * 1000;

/** The daily shuffle turns over at this hour, local time, so no evening spans two days. */
const DAY_TURNS_AT_HOUR = 4;

/**
 * The evening `now` belongs to, as YYYY-MM-DD in the time zone of whatever runs it: the server's (its TZ) for picks.
 * The app goes by the turnover the server gives (`AppStatus.turnover`) instead of working it out on the phone.
 */
export function pickingDay(now: number) {
  const d = eveningOf(now);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Midnight of the date the evening `now` belongs to. By the clock's hour, since on some nights 4 am isn't 4 hours in. */
function eveningOf(now: number) {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getHours() < DAY_TURNS_AT_HOUR ? 1 : 0));
}

/** When the evening `now` belongs to began: the turnover hour on its picking day. */
export function dayStart(now: number) {
  const d = eveningOf(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), DAY_TURNS_AT_HOUR).getTime();
}

/** When the evening `now` belongs to is over: the turnover after `dayStart`. */
export function dayEnd(now: number) {
  // Thirty hours on is the next day whichever way the clocks change.
  return dayStart(dayStart(now) + 30 * 60 * 60 * 1000);
}

/**
 * How many evenings before the one `now` belongs to `at` was: 0 the same one, 1 the one before, also when that was
 * after midnight.
 */
export function eveningsBefore(at: number, now: number) {
  return Math.max(0, Math.round((dayStart(now) - dayStart(at)) / DAY));
}

/** How many days before the evening `now` belongs to `at` was, by the calendar: 0 today, 1 yesterday. */
export function daysBefore(at: number, now: number) {
  const day = new Date(at).setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((eveningOf(now).getTime() - day) / DAY));
}

/** A number of days back as people say it: today, yesterday, 3 days ago. */
export const daysAgoLabel = (days: number) => (days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);

/** The same for any number of days, in the unit people would use: 3 days ago, 10 months ago, a year ago. */
export function agoLabel(days: number) {
  if (days < 30) return daysAgoLabel(days);
  const months = Math.round(days / 30.44);
  if (months < 12) return months === 1 ? 'a month ago' : `${months} months ago`;
  const years = Math.max(1, Math.round(days / 365.25));
  return years === 1 ? 'a year ago' : `${years} years ago`;
}
