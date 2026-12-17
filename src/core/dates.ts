/** Calendar helpers on ISO `YYYY-MM-DD` strings, computed in UTC to avoid timezone drift. */

export type ISODate = string;
export type Frequency = "weekly" | "biweekly" | "semimonthly" | "monthly" | "quarterly" | "semiannual" | "annual";

export const PERIODS_PER_YEAR: Record<Frequency, number> = {
  weekly: 52,
  biweekly: 26,
  semimonthly: 24,
  monthly: 12,
  quarterly: 4,
  semiannual: 2,
  annual: 1,
};

export function parseDate(d: ISODate): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Invalid date: ${d}`);
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function fmtDate(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function today(): ISODate {
  const now = new Date();
  return fmtDate(new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())));
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = parseDate(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmtDate(x);
}

/** Add months, clamping to month end (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(d: ISODate, n: number): ISODate {
  const x = parseDate(d);
  const day = x.getUTCDate();
  const target = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return fmtDate(target);
}

export function daysBetween(a: ISODate, b: ISODate): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86_400_000);
}

/** Whole months from a to b (floor), e.g. 2026-01-15 → 2026-03-14 = 1. */
export function monthsBetween(a: ISODate, b: ISODate): number {
  const da = parseDate(a);
  const db = parseDate(b);
  let months = (db.getUTCFullYear() - da.getUTCFullYear()) * 12 + (db.getUTCMonth() - da.getUTCMonth());
  if (db.getUTCDate() < da.getUTCDate()) months -= 1;
  return months;
}

export function quarterOf(d: ISODate): { year: number; quarter: 1 | 2 | 3 | 4; start: ISODate; end: ISODate } {
  const x = parseDate(d);
  const year = x.getUTCFullYear();
  const quarter = (Math.floor(x.getUTCMonth() / 3) + 1) as 1 | 2 | 3 | 4;
  const startMonth = (quarter - 1) * 3;
  return {
    year,
    quarter,
    start: fmtDate(new Date(Date.UTC(year, startMonth, 1))),
    end: fmtDate(new Date(Date.UTC(year, startMonth + 3, 0))),
  };
}

/** Start of the period containing `d` for a cap period. */
export function periodStart(d: ISODate, period: "month" | "quarter" | "year"): ISODate {
  const x = parseDate(d);
  if (period === "month") return fmtDate(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1)));
  if (period === "quarter") return quarterOf(d).start;
  return fmtDate(new Date(Date.UTC(x.getUTCFullYear(), 0, 1)));
}

/** Next date on/after `from` whose day-of-month is `day` (clamped to month end). */
export function nextDayOfMonth(from: ISODate, day: number): ISODate {
  const x = parseDate(from);
  for (let i = 0; i < 2; i++) {
    const y = x.getUTCFullYear();
    const m = x.getUTCMonth() + i;
    const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const candidate = fmtDate(new Date(Date.UTC(y, m, Math.min(day, lastDay))));
    if (candidate >= from) return candidate;
  }
  throw new Error("unreachable");
}

/** Advance a recurring date by one period of `freq`. */
export function advance(d: ISODate, freq: Frequency): ISODate {
  switch (freq) {
    case "weekly":
      return addDays(d, 7);
    case "biweekly":
      return addDays(d, 14);
    case "semimonthly": {
      // 1st/15th style: alternate +14/+15ish by moving to the 15th or next month's 1st.
      const x = parseDate(d);
      return x.getUTCDate() < 15
        ? fmtDate(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 15)))
        : fmtDate(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1)));
    }
    case "monthly":
      return addMonths(d, 1);
    case "quarterly":
      return addMonths(d, 3);
    case "semiannual":
      return addMonths(d, 6);
    case "annual":
      return addMonths(d, 12);
  }
}

const MONTH_STEPS: Partial<Record<Frequency, number>> = { monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

/** Roll a recurring date forward until it is on/after `from`. */
export function rollForward(d: ISODate, freq: Frequency, from: ISODate): ISODate {
  // Month-based steps count from the original date so the 31st doesn't drift to the 28th after February.
  const step = MONTH_STEPS[freq];
  if (step) {
    let cur = d;
    for (let i = 1; cur < from && i < 10_000; i++) cur = addMonths(d, step * i);
    return cur;
  }
  let cur = d;
  for (let i = 0; cur < from && i < 10_000; i++) cur = advance(cur, freq);
  return cur;
}

/** Convert an amount per `freq` into its average monthly equivalent. */
export function monthlyEquivalent(amountCents: number, freq: Frequency): number {
  return Math.round((amountCents * PERIODS_PER_YEAR[freq]) / 12);
}

/**
 * First day of the billing cycle containing `d`, for a card whose statement closes on `statementDay`.
 * The cycle starts the day after the previous close (closing days clamp to short months).
 */
export function billingCycleStart(d: ISODate, statementDay: number): ISODate {
  const x = parseDate(d);
  const closeIn = (y: number, m: number) => {
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(statementDay, last)));
  };
  const thisClose = closeIn(x.getUTCFullYear(), x.getUTCMonth());
  const prevClose = x > thisClose ? thisClose : closeIn(x.getUTCFullYear(), x.getUTCMonth() - 1);
  return addDays(fmtDate(prevClose), 1);
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-12-05" → "Dec 5, 2026" (for display; inputs and storage keep ISO dates). Null/empty → "". */
export function formatDate(d: ISODate | null | undefined, opts: { year?: boolean } = {}): string {
  if (!d) return "";
  const [y, m, day] = d.split("-").map(Number);
  if (!y || !m || !day) return d;
  const s = `${MONTH_NAMES[m - 1].slice(0, 3)} ${day}`;
  return opts.year === false ? s : `${s}, ${y}`;
}

/**
 * A moment (an ISO timestamp) in local time: "Dec 13, 2026 · 8:45 PM". `timeZone` is for tests.
 * Not a timestamp → returned as is.
 */
export function formatDateTime(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const parts = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit", hour12: true, timeZone }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${formatDate(`${get("year")}-${get("month")}-${get("day")}`)} · ${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`;
}

/** "2026-12" (or a full date) → "December 2026". */
export function formatMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return `${MONTH_NAMES[m - 1]} ${y}`;
}
