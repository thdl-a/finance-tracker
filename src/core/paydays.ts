/**
 * Payday details: US federal holidays, moving a payday off a weekend or holiday, and how much of a
 * pay period someone worked when they started partway through it.
 */
import { addDays, addMonths, parseDate, type Frequency, type ISODate } from "./dates";

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const weekday = (d: ISODate) => parseDate(d).getUTCDay(); // 0 Sun … 6 Sat

/** The `n`th given weekday of a month (n = -1: the last one). */
function nthWeekday(y: number, m: number, dow: number, n: number): ISODate {
  if (n > 0) {
    const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    return iso(y, m, 1 + ((dow - first + 7) % 7) + (n - 1) * 7);
  }
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const last = new Date(Date.UTC(y, m - 1, lastDay)).getUTCDay();
  return iso(y, m, lastDay - ((last - dow + 7) % 7));
}

/** A fixed-date holiday on a Saturday is observed the Friday before; on a Sunday, the Monday after. */
function observed(d: ISODate): ISODate {
  const w = weekday(d);
  return w === 6 ? addDays(d, -1) : w === 0 ? addDays(d, 1) : d;
}

const cache = new Map<number, Set<ISODate>>();

/** Observed US federal holidays falling in `year` (rules, so no yearly updates needed). */
export function federalHolidays(year: number): Set<ISODate> {
  const hit = cache.get(year);
  if (hit) return hit;
  const forYear = (y: number) => [
    observed(iso(y, 1, 1)), // New Year's Day
    nthWeekday(y, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(y, 2, 1, 3), // Washington's Birthday
    nthWeekday(y, 5, 1, -1), // Memorial Day
    observed(iso(y, 6, 19)), // Juneteenth
    observed(iso(y, 7, 4)), // Independence Day
    nthWeekday(y, 9, 1, 1), // Labor Day
    nthWeekday(y, 10, 1, 2), // Columbus Day
    observed(iso(y, 11, 11)), // Veterans Day
    nthWeekday(y, 11, 4, 4), // Thanksgiving
    observed(iso(y, 12, 25)), // Christmas
  ];
  // Next New Year's Day on a Saturday is observed on Dec 31 of this year.
  const set = new Set([...forYear(year), ...forYear(year + 1)].filter((d) => d.startsWith(`${year}-`)));
  cache.set(year, set);
  return set;
}

export function isBusinessDay(d: ISODate): boolean {
  const w = weekday(d);
  return w !== 0 && w !== 6 && !federalHolidays(Number(d.slice(0, 4))).has(d);
}

export type PaydayShift = "before" | "after" | "none";

/** The day money actually arrives when the scheduled payday is a weekend or federal holiday. */
export function shiftPayday(d: ISODate, shift: PaydayShift = "before"): ISODate {
  if (shift === "none") return d;
  let x = d;
  for (let i = 0; i < 10 && !isBusinessDay(x); i++) x = addDays(x, shift === "before" ? -1 : 1);
  return x;
}

/** Mon–Fri days from `a` to `b`, both included. */
export function weekdaysBetween(a: ISODate, b: ISODate): number {
  let n = 0;
  for (let d = a; d <= b; d = addDays(d, 1)) {
    const w = weekday(d);
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/** The work a regular payday pays for: the period ending `lagDays` before it. */
export function payPeriodFor(payday: ISODate, frequency: Frequency, lagDays = 0): { start: ISODate; end: ISODate } {
  const end = addDays(payday, -lagDays);
  switch (frequency) {
    case "weekly":
      return { start: addDays(end, -6), end };
    case "biweekly":
      return { start: addDays(end, -13), end };
    case "semimonthly": {
      const [y, m, day] = end.split("-").map(Number);
      return { start: day <= 15 ? iso(y, m, 1) : iso(y, m, 16), end };
    }
    default:
      return { start: addDays(addMonths(end, -1), 1), end };
  }
}

/**
 * Share of a full paycheck earned when work started on `startDate`, counting weekdays (Mon–Fri).
 * 1 when the start is on or before the period; 0 when it's after.
 */
export function startShare(period: { start: ISODate; end: ISODate }, startDate: ISODate | null | undefined) {
  const total = weekdaysBetween(period.start, period.end);
  if (!startDate || startDate <= period.start) return { share: 1, worked: total, total };
  if (startDate > period.end) return { share: 0, worked: 0, total };
  const worked = weekdaysBetween(startDate, period.end);
  return { share: total > 0 ? worked / total : 1, worked, total };
}
