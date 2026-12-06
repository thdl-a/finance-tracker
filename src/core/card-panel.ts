/**
 * What a card's panel shows: the next payment, and short status labels (autopay, due soon, missing
 * due day…). Pure: give it the card's facts and today's date.
 */
import { nextAnnualFee } from "./annual-fee";
import { addDays, daysBetween, formatDate, formatMonth, monthsBetween, nextDayOfMonth, type ISODate } from "./dates";
import { formatMoney } from "./money";
import { paymentToPayOffBy } from "./payoff";
import { cardMinimumDue, extraPaymentFor, liveRatePromos, nextDueDate, nextStatementAfter, statementPayment, type PaySetting, type PayStrategy } from "./statements";

export interface CardFacts {
  balanceCents: number;
  creditLimitCents: number;
  apr: number;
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
  statementBalanceCents?: number | null;
  statementDate?: ISODate | null;
  statementFeesCents?: number | null;
  openedOn?: ISODate | null;
  /** The card's own yearly fee, else the fee in its terms. */
  annualFeeCents: number;
  annualFeeMonth?: number | null;
  promotions: { kind: string; startsOn?: ISODate | null; endsOn?: ISODate | null; balanceCents?: number | null; promoApr?: number | null; completed?: boolean | null }[];
}

export interface NextPayment {
  /** What to pay, extra included (null when only the kind of amount is known, e.g. "the statement balance"). */
  amountCents: number | null;
  dueDate: ISODate;
  /** e.g. "statement balance", "minimum · $1,240.00 avoids interest", "estimated minimum". */
  detail: string;
  /** The extra payment included in `amountCents` (or on top of the statement balance). */
  extraCents: number;
}

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface CardFlag {
  text: string;
  tone: Tone;
  /** The form field to fix it in, when it's missing information. */
  fixField?: string;
}

const SPECIAL = new Set(["intro_apr", "balance_transfer", "deferred_interest"]);

/** The next payment: from the last statement when there is one, else an estimate from the due day. Includes any extra payment. */
export function nextPayment(c: CardFacts, today: ISODate): NextPayment | { nothingDue: string } | null {
  const sp = statementPayment({ ...c, today });
  const plus = (extra: number) => (extra > 0 ? ` · includes ${formatMoney(extra)} extra` : "");
  if (sp) {
    const extraCents = extraPaymentFor(c, sp.dueDate);
    const avoid = sp.payInFull || sp.minimumCents >= sp.amountCents;
    const base = avoid ? sp.amountCents : sp.minimumCents;
    const amountCents = Math.min(Math.max(0, c.balanceCents), base + extraCents);
    return avoid
      ? { amountCents, dueDate: sp.dueDate, detail: `statement balance, avoids interest${plus(amountCents - base)}`, extraCents: amountCents - base }
      : { amountCents, dueDate: sp.dueDate, detail: `minimum${plus(amountCents - base)} · ${formatMoney(sp.amountCents)} avoids interest`, extraCents: amountCents - base };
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
  const base = Math.min(c.balanceCents, cardMinimumDue({ ...c, today }));
  const amountCents = Math.min(c.balanceCents, base + extraCents);
  return { amountCents, dueDate, detail: `estimated minimum${plus(amountCents - base)}`, extraCents: amountCents - base };
}

export interface PayoffAdvice {
  /** e.g. "0% rate", "Store financing". */
  label: string;
  balanceCents: number;
  endsOn: ISODate;
  /** Payments left before it ends (one per due date). */
  payments: number;
  /** What to pay each month to clear it in time. */
  monthlyCents: number;
  /** Whether the next payment (extra included) already covers it. */
  onTrack: boolean;
}

/** Due dates from the next one up to `endsOn` (at least 1). */
function paymentsBefore(c: CardFacts, today: ISODate, endsOn: ISODate): number {
  let d = nextDueDate(c, today);
  if (!d || !c.dueDay) return Math.max(1, monthsBetween(today, endsOn));
  let n = 0;
  while (d <= endsOn && n < 600) {
    n++;
    d = nextDayOfMonth(addDays(d, 1), c.dueDay);
  }
  return Math.max(1, n);
}

/**
 * For a card paid at the minimum while a special rate runs: what to pay each month to clear that
 * balance before the rate ends (the regular rate, or back-interest on store financing, starts after).
 */
export function promoPayoffAdvice(c: CardFacts, today: ISODate): PayoffAdvice[] {
  if (c.payStrategy === "statement_full" || c.balanceCents <= 0) return [];
  const pay = nextPayment(c, today);
  const paying = pay && "dueDate" in pay ? pay.amountCents : null;
  return liveRatePromos(c.promotions, today)
    .filter((p) => p.endsOn)
    .map((p) => {
      const balanceCents = Math.min(c.balanceCents, p.balanceCents ?? c.balanceCents);
      const payments = paymentsBefore(c, today, p.endsOn!);
      const rate = p.kind === "deferred_interest" ? 0 : (p.promoApr ?? 0);
      const monthlyCents =
        rate === 0 ? Math.ceil(balanceCents / payments) : (paymentToPayOffBy({ id: "promo", name: "promo", balanceCents, apr: rate, minPaymentCents: 0 }, payments) ?? balanceCents);
      return {
        label: p.kind === "deferred_interest" ? "Store financing" : rate === 0 ? "0% rate" : "Special rate",
        balanceCents,
        endsOn: p.endsOn!,
        payments,
        monthlyCents,
        onTrack: paying != null && paying >= monthlyCents,
      };
    })
    .filter((a) => a.balanceCents > 0);
}

/** Share of the limit in use (0–1+); null without a limit. */
export function utilizationOf(c: Pick<CardFacts, "balanceCents" | "creditLimitCents">): number | null {
  return c.creditLimitCents > 0 ? Math.max(0, c.balanceCents) / c.creditLimitCents : null;
}

/** Short labels for the top of the panel, most urgent first. */
export function cardFlags(c: CardFacts, today: ISODate): CardFlag[] {
  const urgent: CardFlag[] = [];
  const info: CardFlag[] = [];
  if (!c.dueDay) urgent.push({ text: "No due day — add it", tone: "bad", fixField: "dueDay" });
  const pay = nextPayment(c, today);
  if (pay && "dueDate" in pay && !c.autopay) {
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

/** A card's facts from its saved record, its product (for the fee in its terms), balance and special rates. */
export function cardFactsFrom(
  card: Omit<CardFacts, "balanceCents" | "annualFeeCents" | "promotions"> & { annualFeeCents?: number | null },
  product: { annualFeeCents: number } | null | undefined,
  balanceCents: number,
  promotions: CardFacts["promotions"],
): CardFacts {
  return { ...card, balanceCents, annualFeeCents: card.annualFeeCents ?? product?.annualFeeCents ?? 0, promotions };
}
