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

/**
 * After a $0 statement nothing is due that cycle: the next payment is due after the next statement
 * closes. Returns that statement's close and due dates (the first due date on or after `today`).
 */
export function nextStatementAfter(statementDate: ISODate, statementDay: number | null | undefined, dueDay: number, today: ISODate): { closeDate: ISODate; dueDate: ISODate } {
  const day = statementDay ?? Number(statementDate.slice(8, 10));
  let close = statementDate;
  for (let i = 0; i < 24; i++) {
    close = nextDayOfMonth(addDays(close, 1), day);
    const dueDate = statementDueDate(close, dueDay);
    if (dueDate >= today) return { closeDate: close, dueDate };
  }
  return { closeDate: close, dueDate: statementDueDate(close, dueDay) };
}

/** Floor most issuers use for the minimum due (or the whole balance when it is smaller). */
export const MIN_PAYMENT_FLOOR_CENTS = 2_500;

/**
 * Typical issuer minimum due: 1% of the statement balance, plus that month's interest, plus fees,
 * at least $25, never more than the statement. Someone who pays in full is charged no interest.
 */
export function estimateMinimumDue(c: { statementBalanceCents: number; apr: number; feesCents?: number | null; chargesInterest?: boolean; rule?: MinPaymentRule | null }): number {
  const stmt = c.statementBalanceCents;
  if (stmt <= 0) return 0;
  // Some issuers (e.g. Best Buy): $25 plus 1% of the balance.
  if (c.rule === "floor_plus_1pct") return Math.min(stmt, MIN_PAYMENT_FLOOR_CENTS + Math.round(stmt * 0.01));
  const interest = c.chargesInterest === false ? 0 : Math.round((stmt * c.apr) / 12);
  const est = Math.round(stmt * 0.01) + interest + (c.feesCents ?? 0);
  return Math.min(stmt, Math.max(MIN_PAYMENT_FLOOR_CENTS, est));
}

export type PayStrategy = "statement_full" | "minimum";
export type MinPaymentRule = "standard" | "floor_plus_1pct";

/**
 * The card's minimum due. Worked out from the latest statement when there is one (so it follows each
 * new statement); otherwise a minimum entered at setup; otherwise estimated from the current balance.
 */
export function cardMinimumDue(c: {
  balanceCents: number;
  apr: number;
  statementBalanceCents?: number | null;
  statementFeesCents?: number | null;
  minPaymentCents?: number | null;
  payStrategy?: PayStrategy | null;
  minPaymentRule?: MinPaymentRule | null;
}): number {
  const chargesInterest = c.payStrategy !== "statement_full";
  const rule = c.minPaymentRule;
  if (c.statementBalanceCents != null && c.statementBalanceCents > 0) {
    return estimateMinimumDue({ statementBalanceCents: c.statementBalanceCents, apr: c.apr, feesCents: c.statementFeesCents, chargesInterest, rule });
  }
  // $25 + 1%: from the current balance when there's no statement (the card's own rule beats a typed-in figure).
  if (rule === "floor_plus_1pct") return estimateMinimumDue({ statementBalanceCents: c.balanceCents, apr: c.apr, rule });
  if (c.minPaymentCents && c.minPaymentCents > 0) return Math.min(c.minPaymentCents, Math.max(0, c.balanceCents));
  return estimateMinimumDue({ statementBalanceCents: c.balanceCents, apr: c.apr, chargesInterest });
}

/**
 * What to pay by the next due date, or null when there is nothing to show (no statement, paid off,
 * already past due). `amountCents` avoids interest; `minimumCents` is the least that avoids a late fee.
 */
export function statementPayment(c: {
  statementBalanceCents?: number | null;
  statementDate?: ISODate | null;
  statementFeesCents?: number | null;
  dueDay?: number | null;
  balanceCents: number;
  apr?: number;
  payStrategy?: PayStrategy | null;
  minPaymentRule?: MinPaymentRule | null;
  today: ISODate;
}): { amountCents: number; minimumCents: number; payInFull: boolean; dueDate: ISODate; daysLeft: number } | null {
  if (!c.statementBalanceCents || c.statementBalanceCents <= 0 || !c.statementDate || !c.dueDay || c.balanceCents <= 0) return null;
  const dueDate = statementDueDate(c.statementDate, c.dueDay);
  const daysLeft = daysBetween(c.today, dueDate);
  if (daysLeft < 0) return null;
  // Paying the statement (fully or partly) lowers the current balance; never ask for more than is owed now.
  // New charges after a payment can't be told apart from an unpaid statement, so "mark paid" clears it.
  const amountCents = Math.min(c.statementBalanceCents, c.balanceCents);
  const minimumCents = Math.min(
    amountCents,
    estimateMinimumDue({ statementBalanceCents: c.statementBalanceCents, apr: c.apr ?? 0, feesCents: c.statementFeesCents, chargesInterest: c.payStrategy !== "statement_full", rule: c.minPaymentRule }),
  );
  return { amountCents, minimumCents, payInFull: c.payStrategy === "statement_full", dueDate, daysLeft };
}
