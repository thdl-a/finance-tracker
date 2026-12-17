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

/**
 * The close date of a statement that hasn't been entered yet, from the day after it closes; null when
 * the one on file is current, or the card has no statement day.
 */
export function statementToEnter(c: { statementDay?: number | null; statementDate?: ISODate | null }, today: ISODate): ISODate | null {
  const closed = statementCloseDate(addDays(today, -1), c.statementDay);
  return closed && (!c.statementDate || c.statementDate < closed) ? closed : null;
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

/** A special rate on a card (0% purchases, balance transfer, store financing), as far as interest goes. */
export interface RatePromo {
  kind: string;
  promoApr?: number | null;
  /** The part of the balance it covers; null = the whole card. */
  balanceCents?: number | null;
  startsOn?: ISODate | null;
  endsOn?: ISODate | null;
  completed?: boolean | null;
}

const RATE_PROMOS = new Set(["intro_apr", "balance_transfer", "deferred_interest"]);

/** Special rates in force today: started, not ended, not marked paid off, and covering something. */
export function liveRatePromos<P extends RatePromo>(promos: readonly P[] | null | undefined, today: ISODate): P[] {
  return (promos ?? []).filter(
    (p) => RATE_PROMOS.has(p.kind) && !p.completed && (!p.startsOn || p.startsOn <= today) && (p.endsOn == null || p.endsOn >= today) && (p.balanceCents == null || p.balanceCents > 0),
  );
}

/** The rate a special rate charges while it runs (store financing charges nothing until it ends). */
const promoRate = (p: RatePromo) => (p.kind === "deferred_interest" ? 0 : (p.promoApr ?? 0));

/**
 * A month's interest on `balanceCents`: the part on a special rate at that rate, the rest at the card's
 * APR. Without `today`, special rates are ignored.
 */
export function monthlyInterestCents(balanceCents: number, apr: number, promos?: readonly RatePromo[] | null, today?: ISODate): number {
  if (balanceCents <= 0) return 0;
  const live = today ? liveRatePromos(promos, today) : [];
  const whole = live.find((p) => p.balanceCents == null);
  if (whole) return Math.round((balanceCents * promoRate(whole)) / 12);
  let rest = balanceCents;
  let interest = 0;
  for (const p of live) {
    const part = Math.min(rest, p.balanceCents ?? 0);
    rest -= part;
    interest += (part * promoRate(p)) / 12;
  }
  return Math.round(interest + (rest * apr) / 12);
}

/**
 * The issuer's minimum due: 1% of the statement balance plus that month's interest and fees, or $25 if
 * that's more, never more than the statement. Interest is what's actually charged: none when the last
 * statement was paid in full, and only the special rate on balances under one.
 */
export function estimateMinimumDue(c: {
  statementBalanceCents: number;
  apr: number;
  feesCents?: number | null;
  chargesInterest?: boolean;
  promotions?: readonly RatePromo[] | null;
  today?: ISODate;
}): number {
  const stmt = c.statementBalanceCents;
  if (stmt <= 0) return 0;
  const interest = c.chargesInterest === false ? 0 : monthlyInterestCents(stmt, c.apr, c.promotions, c.today);
  const est = Math.round(stmt * 0.01) + interest + (c.feesCents ?? 0);
  return Math.min(stmt, Math.max(MIN_PAYMENT_FLOOR_CENTS, est));
}

/**
 * How a card is paid each month. "split" (only ever chosen by Automatic): the regular-rate part of the
 * statement in full, plus what clears each 0% part by its end date.
 */
export type PayStrategy = "statement_full" | "minimum" | "split";
/** What the user picks: "auto" works it out from the card's rates. */
export type PaySetting = "statement_full" | "minimum" | "auto";

/**
 * The pay strategy in effect today. Automatic (or not set): the minimum when the whole card is at 0%;
 * the regular part in full plus the 0% payoff amount when only part of it is; else the full statement.
 */
export function resolvePayStrategy(setting: PaySetting | null | undefined, apr: number, promos: readonly RatePromo[] | null | undefined, today: ISODate): PayStrategy {
  if (setting === "statement_full" || setting === "minimum") return setting;
  if (apr === 0) return "minimum";
  const zero = liveRatePromos(promos, today).filter((p) => promoRate(p) === 0);
  if (zero.length === 0) return "statement_full";
  return zero.some((p) => p.balanceCents == null) ? "minimum" : "split";
}

/** Due dates from `firstDue` up to `endsOn`, one a month on `dueDay` (at least 1). */
export function paymentsUntil(firstDue: ISODate, endsOn: ISODate, dueDay: number): number {
  let d = firstDue;
  let n = 0;
  while (d <= endsOn && n < 600) {
    n++;
    d = nextDayOfMonth(addDays(d, 1), dueDay);
  }
  return Math.max(1, n);
}

/**
 * The "split" payment on a bill of `billCents` due `dueDate`: the part not under a special rate in
 * full, plus an even share of each special-rate part over the payments left before it ends.
 */
export function splitPaymentCents(
  c: { promotions?: readonly RatePromo[] | null; dueDay?: number | null },
  billCents: number,
  dueDate: ISODate,
  today: ISODate,
): { totalCents: number; regularCents: number; installmentsCents: number } {
  const parts = liveRatePromos(c.promotions, today).filter((p) => p.balanceCents != null);
  let left = Math.max(0, billCents);
  let installmentsCents = 0;
  for (const p of parts) {
    const bal = p.balanceCents!;
    left = Math.max(0, left - bal);
    const n = p.endsOn && c.dueDay ? paymentsUntil(dueDate, p.endsOn, c.dueDay) : 1;
    installmentsCents += p.endsOn ? Math.ceil(bal / n) : 0;
  }
  return { totalCents: left + installmentsCents, regularCents: left, installmentsCents };
}

/** The strategy for a card that may still say "auto": resolved when today is known, else the minimum (the cautious guess). */
function strategyOf(c: { payStrategy?: PaySetting | PayStrategy | null; apr?: number; promotions?: readonly RatePromo[] | null; today?: ISODate }): PayStrategy {
  if (c.payStrategy === "statement_full" || c.payStrategy === "minimum" || c.payStrategy === "split") return c.payStrategy;
  return c.today ? resolvePayStrategy(c.payStrategy, c.apr ?? 0, c.promotions, c.today) : "minimum";
}

/**
 * The extra the user pays on top of the usual payment, for the payment due on `dueDate`: every month,
 * or once (only up to the due date it was set for), and not before `extraPaymentFrom` (an extra set
 * after a due date was already paid starts with the next one).
 */
export function extraPaymentFor(c: { extraPaymentCents?: number | null; extraPaymentUntil?: ISODate | null; extraPaymentFrom?: ISODate | null }, dueDate: ISODate): number {
  const extra = c.extraPaymentCents ?? 0;
  if (extra <= 0) return 0;
  if (c.extraPaymentFrom && dueDate < c.extraPaymentFrom) return 0;
  return c.extraPaymentUntil && dueDate > c.extraPaymentUntil ? 0 : extra;
}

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
  payStrategy?: PaySetting | PayStrategy | null;
  promotions?: readonly RatePromo[] | null;
  today?: ISODate;
}): number {
  const chargesInterest = strategyOf(c) === "minimum";
  const promo = { promotions: c.promotions, today: c.today };
  if (c.statementBalanceCents != null && c.statementBalanceCents > 0) {
    return estimateMinimumDue({ statementBalanceCents: c.statementBalanceCents, apr: c.apr, feesCents: c.statementFeesCents, chargesInterest, ...promo });
  }
  if (c.minPaymentCents && c.minPaymentCents > 0) return Math.min(c.minPaymentCents, Math.max(0, c.balanceCents));
  return estimateMinimumDue({ statementBalanceCents: c.balanceCents, apr: c.apr, chargesInterest, ...promo });
}

/**
 * The next payment's due date: the unpaid statement's, else the one after the next statement when the
 * last was $0, else the next due day. null without a due day.
 */
export function nextDueDate(
  c: { statementBalanceCents?: number | null; statementDate?: ISODate | null; statementDay?: number | null; dueDay?: number | null; balanceCents: number },
  today: ISODate,
): ISODate | null {
  if (!c.dueDay) return null;
  if (c.statementBalanceCents && c.statementBalanceCents > 0 && c.statementDate && c.balanceCents > 0) {
    const due = statementDueDate(c.statementDate, c.dueDay);
    if (due >= today) return due;
  }
  if (c.statementBalanceCents === 0 && c.statementDate) return nextStatementAfter(c.statementDate, c.statementDay, c.dueDay, today).dueDate;
  return nextDayOfMonth(today, c.dueDay);
}

/** A payment already made ("Mark paid"), for the payment due `dueOn`. */
export interface PaymentMade {
  dueOn: ISODate;
  paidOn: ISODate;
  amountCents: number;
}

/**
 * What's been paid toward the payment due `dueDate`. When that payment is for an entered statement
 * (closed on `statementDate`), only payments made after it closed count: earlier ones are already in its balance.
 */
export function paidToward(payments: readonly PaymentMade[] | null | undefined, dueDate: ISODate, statementDate?: ISODate | null): number {
  return (payments ?? []).filter((p) => p.dueOn === dueDate && (!statementDate || p.paidOn > statementDate)).reduce((s, p) => s + p.amountCents, 0);
}

/**
 * A card's next due date and what's already been paid toward it. Paying lowers the card's balance, so
 * the payment due is worked out from the balance before those payments (`balanceBeforeCents`), and
 * what's been paid comes off it. A card paid down to $0 still shows that due date, as paid.
 */
export function cardPaidTowardNext(
  c: { statementBalanceCents?: number | null; statementDate?: ISODate | null; statementDay?: number | null; dueDay?: number | null; balanceCents: number },
  payments: readonly PaymentMade[] | null | undefined,
  today: ISODate,
): { dueDate: ISODate | null; paidCents: number; balanceBeforeCents: number } {
  const none = { dueDate: nextDueDate(c, today), paidCents: 0, balanceBeforeCents: c.balanceCents };
  if (!payments?.length || !c.dueDay) return none;
  // The due date as if something were still owed (a payment may have brought the balance to $0).
  const dueDate = nextDueDate({ ...c, balanceCents: Math.max(1, c.balanceCents) }, today);
  if (!dueDate) return none;
  const forStatement = !!c.statementBalanceCents && c.statementBalanceCents > 0 && !!c.statementDate && statementDueDate(c.statementDate, c.dueDay) === dueDate;
  const after = forStatement ? c.statementDate : null;
  const paidCents = paidToward(payments, dueDate, after);
  // Paid ahead toward later due dates: that money also lowered the balance, but isn't for this payment.
  const aheadCents = payments.filter((p) => p.dueOn > dueDate && (!after || p.paidOn > after)).reduce((s, p) => s + p.amountCents, 0);
  if (paidCents <= 0 && aheadCents <= 0) return none;
  return { dueDate, paidCents, balanceBeforeCents: c.balanceCents + paidCents + aheadCents };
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
  payStrategy?: PaySetting | PayStrategy | null;
  promotions?: readonly RatePromo[] | null;
  today: ISODate;
}): { amountCents: number; minimumCents: number; payInFull: boolean; dueDate: ISODate; daysLeft: number; strategy: PayStrategy; plannedCents: number; zeroUntil: ISODate | null } | null {
  if (!c.statementBalanceCents || c.statementBalanceCents <= 0 || !c.statementDate || !c.dueDay || c.balanceCents <= 0) return null;
  const dueDate = statementDueDate(c.statementDate, c.dueDay);
  const daysLeft = daysBetween(c.today, dueDate);
  if (daysLeft < 0) return null;
  // Paying the statement (fully or partly) lowers the current balance; never ask for more than is owed now.
  // New charges after a payment can't be told apart from an unpaid statement, so payments marked paid
  // are handled by the caller: it passes the balance before them (cardPaidTowardNext) and takes them off.
  const amountCents = Math.min(c.statementBalanceCents, c.balanceCents);
  const minimumCents = Math.min(
    amountCents,
    estimateMinimumDue({
      statementBalanceCents: c.statementBalanceCents,
      apr: c.apr ?? 0,
      feesCents: c.statementFeesCents,
      chargesInterest: strategyOf(c) === "minimum",
      promotions: c.promotions,
      today: c.today,
    }),
  );
  const strategy = strategyOf(c);
  // What this card's way of paying sends: the statement, the minimum, or the split amount (never less than the minimum).
  const plannedCents =
    strategy === "statement_full"
      ? amountCents
      : strategy === "minimum"
        ? minimumCents
        : Math.min(amountCents, Math.max(minimumCents, splitPaymentCents(c, amountCents, dueDate, c.today).totalCents));
  return { amountCents, minimumCents, payInFull: strategy === "statement_full", dueDate, daysLeft, strategy, plannedCents, zeroUntil: zeroCoversBalance(c.promotions, c.balanceCents, c.today) };
}

/**
 * When a 0% rate (not store financing) covers the whole balance: the day the first such rate ends.
 * Until then no interest is charged, so "pay the statement to avoid interest" doesn't apply.
 */
export function zeroCoversBalance(promos: readonly RatePromo[] | null | undefined, balanceCents: number, today: ISODate): ISODate | null {
  const zero = liveRatePromos(promos, today).filter((p) => p.kind !== "deferred_interest" && (p.promoApr ?? 0) === 0 && p.endsOn);
  if (zero.length === 0 || balanceCents <= 0) return null;
  const covered = zero.some((p) => p.balanceCents == null) ? balanceCents : zero.reduce((s, p) => s + (p.balanceCents ?? 0), 0);
  if (covered < balanceCents) return null;
  return zero.map((p) => p.endsOn!).sort()[0];
}
