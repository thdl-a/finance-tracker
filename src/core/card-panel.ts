/**
 * What a card's panel shows: the next payment, and short status labels (autopay, due soon, missing
 * due day…). Pure: give it the card's facts and today's date.
 */
import { nextAnnualFee } from "./annual-fee";
import { daysBetween, formatDate, formatMonth, nextDayOfMonth, type ISODate } from "./dates";
import { formatMoney } from "./money";
import { cardMinimumDue, nextStatementAfter, statementPayment, type MinPaymentRule, type PayStrategy } from "./statements";

export interface CardFacts {
  balanceCents: number;
  creditLimitCents: number;
  apr: number;
  dueDay?: number | null;
  statementDay?: number | null;
  autopay?: boolean;
  payStrategy?: PayStrategy | null;
  minPaymentRule?: MinPaymentRule | null;
  minPaymentCents?: number | null;
  statementBalanceCents?: number | null;
  statementDate?: ISODate | null;
  statementFeesCents?: number | null;
  openedOn?: ISODate | null;
  /** The card's own yearly fee, else the fee in its terms. */
  annualFeeCents: number;
  annualFeeMonth?: number | null;
  promotions: { kind: string; endsOn?: ISODate | null; balanceCents?: number | null; promoApr?: number | null; completed?: boolean }[];
}

export interface NextPayment {
  /** What to pay (null when only the kind of amount is known, e.g. "the statement balance"). */
  amountCents: number | null;
  dueDate: ISODate;
  /** e.g. "statement balance", "minimum · $1,240.00 avoids interest", "estimated minimum". */
  detail: string;
}

export type Tone = "neutral" | "good" | "warn" | "bad";

export interface CardFlag {
  text: string;
  tone: Tone;
  /** The form field to fix it in, when it's missing information. */
  fixField?: string;
}

const SPECIAL = new Set(["intro_apr", "balance_transfer", "deferred_interest"]);

/** The next payment: from the last statement when there is one, else an estimate from the due day. */
export function nextPayment(c: CardFacts, today: ISODate): NextPayment | { nothingDue: string } | null {
  const sp = statementPayment({ ...c, today });
  if (sp) {
    const avoid = sp.payInFull || sp.minimumCents >= sp.amountCents;
    return avoid
      ? { amountCents: sp.amountCents, dueDate: sp.dueDate, detail: "statement balance, avoids interest" }
      : { amountCents: sp.minimumCents, dueDate: sp.dueDate, detail: `minimum · ${formatMoney(sp.amountCents)} avoids interest` };
  }
  if (c.balanceCents <= 0) return { nothingDue: "Nothing owed" };
  if (!c.dueDay) return null;
  // A $0 statement: nothing due this cycle; what's on the card now is due after the next statement.
  if (c.statementBalanceCents === 0 && c.statementDate) {
    const next = nextStatementAfter(c.statementDate, c.statementDay, c.dueDay, today);
    return { nothingDue: `Nothing due this cycle; next statement closes ${formatDate(next.closeDate, { year: false })}` };
  }
  const dueDate = nextDayOfMonth(today, c.dueDay);
  if (c.payStrategy === "statement_full") return { amountCents: null, dueDate, detail: "your statement balance" };
  return { amountCents: Math.min(c.balanceCents, cardMinimumDue(c)), dueDate, detail: "estimated minimum" };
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
  if (c.payStrategy === "statement_full") info.push({ text: "Pays in full", tone: "good" });
  else if (c.payStrategy === "minimum") info.push({ text: "Pays the minimum", tone: "neutral" });
  if (c.minPaymentRule === "floor_plus_1pct") info.push({ text: "Minimum: $25 + 1%", tone: "neutral" });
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
