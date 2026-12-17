/**
 * What a card's panel shows: the next payment, and short status labels (autopay, due soon, missing
 * due day…). Pure: give it the card's facts and today's date.
 */
import { nextAnnualFee } from "./annual-fee";
import { daysBetween, formatDate, formatMonth, monthsBetween, nextDayOfMonth, type ISODate } from "./dates";
import { formatMoney } from "./money";
import {
  cardMinimumDue,
  cardPaidTowardNext,
  extraPaymentFor,
  liveRatePromos,
  nextDueDate,
  nextStatementAfter,
  paymentsUntil,
  splitPaymentCents,
  statementPayment,
  type PaySetting,
  type PaymentMade,
  type PayStrategy,
} from "./statements";
import { cardAprOf } from "./stand-ins";
import { zeroPayoffDate } from "./plan";

export interface CardFacts {
  balanceCents: number;
  /** null = not added yet. */
  creditLimitCents: number | null;
  /** The APR for the math: the card's own, or a stand-in when it isn't added yet (`aprEstimated`). */
  apr: number;
  aprEstimated?: boolean;
  /** The limit was marked "doesn't apply" in setup (e.g. a charge card): no "add it" reminder. */
  limitSkipped?: boolean;
  dueDay?: number | null;
  statementDay?: number | null;
  autopay?: boolean;
  /** How it's paid today (Automatic already worked out). */
  payStrategy?: PayStrategy | null;
  /** What the user picked, to label Automatic. */
  payStrategySetting?: PaySetting | null;
  minPaymentCents?: number | null;
  extraPaymentCents?: number | null;
  extraPaymentUntil?: ISODate | null;
  extraPaymentFrom?: ISODate | null;
  statementBalanceCents?: number | null;
  statementDate?: ISODate | null;
  statementFeesCents?: number | null;
  openedOn?: ISODate | null;
  /** The card's own yearly fee, else the fee in its terms. */
  annualFeeCents: number;
  annualFeeMonth?: number | null;
  promotions: { kind: string; startsOn?: ISODate | null; endsOn?: ISODate | null; balanceCents?: number | null; promoApr?: number | null; completed?: boolean | null }[];
  /** Payments marked paid (recent ones are enough): what's been paid comes off the next payment. */
  payments?: readonly PaymentMade[];
}

export interface NextPayment {
  /** What to pay, extra included (null when only the kind of amount is known, e.g. "the statement balance"). */
  amountCents: number | null;
  dueDate: ISODate;
  /** e.g. "statement balance", "minimum · $1,240.00 avoids interest", "estimated minimum". */
  detail: string;
  /** The extra payment included in `amountCents` (or on top of the statement balance). */
  extraCents: number;
  /** Already paid toward this due date (marked paid); `amountCents` is what's left. */
  paidCents?: number;
}

/** Paid in full for its due date: nothing left, or a statement-balance payment with something paid toward it. */
export function isPaid(p: NextPayment): boolean {
  return (p.paidCents ?? 0) > 0 && (p.amountCents == null || p.amountCents <= 0);
}

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface CardFlag {
  text: string;
  tone: Tone;
  /** The form field to fix it in, when it's missing information. */
  fixField?: string;
}

const SPECIAL = new Set(["intro_apr", "balance_transfer", "deferred_interest"]);

/**
 * The next payment: from the last statement when there is one, else an estimate from the due day.
 * Includes any extra payment, less what's already been paid toward that due date.
 */
export function nextPayment(c: CardFacts, today: ISODate): NextPayment | { nothingDue: string } | null {
  const paid = cardPaidTowardNext(c, c.payments, today);
  const pay = paymentDue({ ...c, balanceCents: paid.balanceBeforeCents }, today);
  if (paid.paidCents <= 0 || !pay || !("dueDate" in pay) || pay.dueDate !== paid.dueDate) return pay;
  const paidNote = `${formatMoney(paid.paidCents)} paid`;
  if (pay.amountCents == null) return { ...pay, paidCents: paid.paidCents, detail: paidNote };
  const left = Math.max(0, pay.amountCents - paid.paidCents);
  return { ...pay, amountCents: left, paidCents: paid.paidCents, detail: left > 0 ? `left to pay: ${pay.detail} · ${paidNote} already` : paidNote };
}

/** The next payment before anything paid toward it comes off. */
function paymentDue(c: CardFacts, today: ISODate): NextPayment | { nothingDue: string } | null {
  const sp = statementPayment({ ...c, today });
  const plus = (extra: number) => (extra > 0 ? ` · includes ${formatMoney(extra)} extra` : "");
  if (sp) {
    const extraCents = extraPaymentFor(c, sp.dueDate);
    const base = sp.plannedCents;
    const amountCents = Math.min(Math.max(0, c.balanceCents), base + extraCents);
    const added = amountCents - base;
    if (base >= sp.amountCents) return { amountCents, dueDate: sp.dueDate, detail: `statement balance, avoids interest${plus(added)}`, extraCents: added };
    if (sp.strategy === "split") return { amountCents, dueDate: sp.dueDate, detail: `regular balance in full + this month's share of the 0% balance${plus(added)}`, extraCents: added };
    const why = sp.zeroUntil ? `0% until ${formatDate(sp.zeroUntil)}` : `${formatMoney(sp.amountCents)} avoids interest`;
    return { amountCents, dueDate: sp.dueDate, detail: `minimum${plus(added)} · ${why}`, extraCents: added };
  }
  if (c.balanceCents <= 0) return { nothingDue: "Nothing owed" };
  if (!c.dueDay) return null;
  // A $0 statement: nothing due this cycle; what's on the card now is due after the next statement.
  if (c.statementBalanceCents === 0 && c.statementDate) {
    const next = nextStatementAfter(c.statementDate, c.statementDay, c.dueDay, today);
    return { nothingDue: `Nothing due this cycle; next statement closes ${formatDate(next.closeDate, { year: false })}` };
  }
  const dueDate = nextDayOfMonth(today, c.dueDay);
  const extraCents = extraPaymentFor(c, dueDate);
  if (c.payStrategy === "statement_full") return { amountCents: null, dueDate, detail: `your statement balance${extraCents ? ` + ${formatMoney(extraCents)} extra` : ""}`, extraCents };
  const min = Math.min(c.balanceCents, cardMinimumDue({ ...c, today }));
  if (c.payStrategy === "split") {
    const base = Math.min(c.balanceCents, Math.max(min, splitPaymentCents(c, c.balanceCents, dueDate, today).totalCents));
    const amountCents = Math.min(c.balanceCents, base + extraCents);
    return { amountCents, dueDate, detail: `estimated: regular balance in full + this month's share of the 0% balance${plus(amountCents - base)}`, extraCents: amountCents - base };
  }
  const base = min;
  const amountCents = Math.min(c.balanceCents, base + extraCents);
  return { amountCents, dueDate, detail: `estimated minimum${plus(amountCents - base)}`, extraCents: amountCents - base };
}

export interface PayoffAdvice {
  /** e.g. "0% rate", "Store financing". */
  label: string;
  balanceCents: number;
  endsOn: ISODate;
  /** The date to have it paid by: for 0% and other special rates, a month before it ends (as the plan aims); store financing, the end date. */
  payoffBy: ISODate;
  /** Payments left before `payoffBy` (one per due date). */
  payments: number;
  /** What to pay each month to clear it in time. */
  monthlyCents: number;
  /** The regular-rate balance that gets paid first (counted in `monthlyCents`). */
  regularCents: number;
  /** Whether the next payment (extra included) already covers it. */
  onTrack: boolean;
}

/**
 * The smallest steady monthly payment on the card that clears a special-rate part within `payments`
 * payments, when anything above the minimum goes to the higher-rate balance first (as US issuers must
 * apply it): the regular balance is paid down first, then the special-rate part.
 */
export function paymentToClearPromo(regularCents: number, regularApr: number, promoCents: number, promoApr: number, payments: number): number {
  const clears = (pay: number) => {
    let r = regularCents;
    let p = promoCents;
    for (let i = 0; i < payments; i++) {
      r += Math.round((r * regularApr) / 12);
      p += Math.round((p * promoApr) / 12);
      const toRegular = Math.min(pay, r);
      r -= toRegular;
      p -= Math.min(pay - toRegular, p);
    }
    return p <= 0;
  };
  let lo = 0;
  let hi = Math.ceil(regularCents * (1 + regularApr) + promoCents * (1 + promoApr)) + 1;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (clears(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * For a card paid at less than the full balance while a special rate runs: what to pay on the card
 * each month to clear that part before the rate ends (the regular rate, or back-interest on store
 * financing, starts after). The regular-rate balance counts first, as the issuer applies payments.
 */
export function promoPayoffAdvice(c: CardFacts, today: ISODate): PayoffAdvice[] {
  if (c.payStrategy === "statement_full" || c.balanceCents <= 0) return [];
  const pay = nextPayment(c, today);
  const paying = pay && "dueDate" in pay && pay.amountCents != null ? pay.amountCents + (pay.paidCents ?? 0) : null;
  const live = liveRatePromos(c.promotions, today);
  const parts = live.filter((p) => p.balanceCents != null);
  const partsTotal = Math.min(c.balanceCents, parts.reduce((s, p) => s + p.balanceCents!, 0));
  const whole = live.some((p) => p.balanceCents == null);
  const firstDue = nextDueDate(c, today);
  return live
    .filter((p) => p.endsOn)
    .map((p) => {
      const balanceCents = Math.min(c.balanceCents, p.balanceCents ?? c.balanceCents);
      // Same deadline as the plan: a month early, so a late statement can't push it past the end.
      const payoffBy = p.kind === "deferred_interest" ? p.endsOn! : zeroPayoffDate(p.endsOn!, c.dueDay, today).payoffBy;
      const payments = firstDue && c.dueDay ? (firstDue <= payoffBy ? paymentsUntil(firstDue, payoffBy, c.dueDay) : 1) : Math.max(1, monthsBetween(today, payoffBy));
      const rate = p.kind === "deferred_interest" ? 0 : (p.promoApr ?? 0);
      // The rest of the card at the regular rate (none when the whole card is on the special rate).
      const regular = whole ? 0 : Math.max(0, c.balanceCents - partsTotal);
      const monthlyCents = paymentToClearPromo(regular, c.apr, balanceCents, rate, payments);
      return {
        label: p.kind === "deferred_interest" ? "Store financing" : rate === 0 ? "0% rate" : "Special rate",
        balanceCents,
        endsOn: p.endsOn!,
        payoffBy,
        payments,
        monthlyCents,
        regularCents: regular,
        onTrack: paying != null && paying >= monthlyCents,
      };
    })
    .filter((a) => a.balanceCents > 0);
}

/** Share of the limit in use (0–1+); null without a limit. */
export function utilizationOf(c: Pick<CardFacts, "balanceCents" | "creditLimitCents">): number | null {
  return c.creditLimitCents != null && c.creditLimitCents > 0 ? Math.max(0, c.balanceCents) / c.creditLimitCents : null;
}

/** Short labels for the top of the panel, most urgent first. */
export function cardFlags(c: CardFacts, today: ISODate): CardFlag[] {
  const urgent: CardFlag[] = [];
  const info: CardFlag[] = [];
  if (!c.dueDay) urgent.push({ text: "No due day — add it", tone: "bad", fixField: "dueDay" });
  if (c.aprEstimated) urgent.push({ text: "No interest rate yet — add it", tone: "warn", fixField: "apr" });
  if (c.creditLimitCents == null && !c.limitSkipped) info.push({ text: "No credit limit yet — add it", tone: "neutral", fixField: "limit" });
  const pay = nextPayment(c, today);
  if (pay && "dueDate" in pay && isPaid(pay)) info.push({ text: `Paid for ${formatDate(pay.dueDate, { year: false })}`, tone: "good" });
  else if (pay && "dueDate" in pay && !c.autopay) {
    const days = daysBetween(today, pay.dueDate);
    if (days <= 7) urgent.push({ text: days <= 0 ? "Due today" : `Due in ${days} day${days === 1 ? "" : "s"}`, tone: days <= 2 ? "bad" : "warn" });
  }
  for (const p of c.promotions) {
    if (!SPECIAL.has(p.kind) || p.completed || !p.endsOn || p.endsOn < today) continue;
    const days = daysBetween(today, p.endsOn);
    if (days <= 60) urgent.push({ text: `${p.kind === "deferred_interest" ? "Financing" : "0% rate"} ends in ${days} day${days === 1 ? "" : "s"}`, tone: days <= 30 ? "bad" : "warn" });
  }
  const fee = nextAnnualFee({ feeCents: c.annualFeeCents, feeMonth: c.annualFeeMonth, openedOn: c.openedOn }, today);
  if (fee && (fee.thisMonth || daysBetween(today, fee.startsOn) <= 45)) {
    urgent.push({ text: `${formatMoney(fee.amountCents)} fee ${fee.thisMonth ? "this month" : `in ${formatMonth(fee.month).split(" ")[0]}`}`, tone: "warn" });
  }
  if (c.autopay) info.push({ text: "Autopay on", tone: "good" });
  const auto = (c.payStrategySetting ?? "auto") === "auto";
  if (c.payStrategy === "statement_full") info.push({ text: "Pays in full", tone: "good" });
  else if (c.payStrategy === "minimum") info.push({ text: auto ? "Pays the minimum while 0%" : "Pays the minimum", tone: "neutral" });
  else if (c.payStrategy === "split") info.push({ text: "Pays the regular part in full + the 0% part on time", tone: "good" });
  return [...urgent, ...info];
}

/** Sort key: soonest payment first; cards with nothing due, then cards missing a due day, last. */
export function dueSortKey(c: CardFacts, today: ISODate): string {
  const pay = nextPayment(c, today);
  if (pay && "dueDate" in pay) return `0${pay.dueDate}`;
  return pay ? "1" : "2";
}

/** The special rates still running, for the panel: "0% until Mar 15, 2027 on $800.00". */
export function specialRateLines(c: CardFacts, today: ISODate): string[] {
  return c.promotions
    .filter((p) => SPECIAL.has(p.kind) && !p.completed && p.endsOn && p.endsOn >= today)
    .map((p) => {
      const rate = p.kind === "deferred_interest" ? "No interest if paid" : `${+((p.promoApr ?? 0) * 100).toFixed(2)}%`;
      return `${rate} until ${formatDate(p.endsOn!)}${p.balanceCents != null ? ` on ${formatMoney(p.balanceCents)}` : ""}`;
    });
}

/**
 * A card's facts from its saved record, its product (for the fee in its terms), balance and special rates.
 * An APR not added yet becomes the stand-in (core/stand-ins), flagged with `aprEstimated`.
 */
export function cardFactsFrom(
  card: Omit<CardFacts, "balanceCents" | "annualFeeCents" | "promotions" | "apr" | "aprEstimated"> & { apr: number | null; annualFeeCents?: number | null },
  product: { annualFeeCents: number } | null | undefined,
  balanceCents: number,
  promotions: CardFacts["promotions"],
): CardFacts {
  const { apr, estimated } = cardAprOf(card);
  return { ...card, apr, aprEstimated: estimated, balanceCents, annualFeeCents: card.annualFeeCents ?? product?.annualFeeCents ?? 0, promotions };
}
