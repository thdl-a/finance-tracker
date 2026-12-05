/** Credit card statements: when the latest statement balance is due. */
import { addDays, daysBetween, nextDayOfMonth, type ISODate } from "./dates";

/**
 * Close date of the statement that was most recent on/before `asOf`. Without a statement day the
 * close date is unknown (guessing from the entry date would put the due date a month off), so null.
 */
export function statementCloseDate(asOf: ISODate, statementDay: number | null | undefined): ISODate | null {
  if (!statementDay) return null;
  // Latest day-of-month `statementDay` (clamped) on or before asOf.
  for (let back = 0; back < 62; back++) {
    const d = addDays(asOf, -back);
    const last = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)), 0)).getUTCDate();
    if (Number(d.slice(8, 10)) === Math.min(statementDay, last)) return d;
  }
  return asOf;
}

/** Payment due date for a statement closed on `statementDate`: the first `dueDay` after it. */
export function statementDueDate(statementDate: ISODate, dueDay: number): ISODate {
  return nextDayOfMonth(addDays(statementDate, 1), dueDay);
}

/** What to pay to avoid interest, or null when there is nothing to show (no statement, paid off, already past due). */
export function statementPayment(c: {
  statementBalanceCents?: number | null;
  statementDate?: ISODate | null;
  dueDay?: number | null;
  balanceCents: number;
  today: ISODate;
}): { amountCents: number; dueDate: ISODate; daysLeft: number } | null {
  if (!c.statementBalanceCents || c.statementBalanceCents <= 0 || !c.statementDate || !c.dueDay || c.balanceCents <= 0) return null;
  const dueDate = statementDueDate(c.statementDate, c.dueDay);
  const daysLeft = daysBetween(c.today, dueDate);
  if (daysLeft < 0) return null;
  // Paying the statement (fully or partly) lowers the current balance; never ask for more than is owed now.
  // New charges after a payment can't be told apart from an unpaid statement, so "mark paid" clears it.
  return { amountCents: Math.min(c.statementBalanceCents, c.balanceCents), dueDate, daysLeft };
}
