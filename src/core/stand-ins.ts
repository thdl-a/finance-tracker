/**
 * Stand-ins for values the user chose to add later in setup (the columns are nullable).
 *
 * The core math works on numbers, so services swap a stand-in in at the boundary and the plan says
 * so, so it never looks more certain than it is. Each stand-in leans to the safe side:
 *  - card APR: assume a high rate, so the card is paid first and its interest isn't underestimated;
 *  - card limit: unknown, so utilization is left out rather than guessed;
 *  - loan rate: assume 0% and send no extra money there, since we can't tell if paying it early pays off;
 *  - loan payment, bill amount: left out of what you must pay (never guessed), with a note to add it.
 * A goal's target doesn't change the plan (goals are funded by their monthly amount): it's only a reminder.
 */

/** A high but common card APR, used when a card's APR isn't added yet. */
export const STAND_IN_CARD_APR = 0.2999;

/** A card's APR for the math, and whether it's a stand-in. */
export function cardAprOf(c: { apr: number | null }): { apr: number; estimated: boolean } {
  return c.apr == null ? { apr: STAND_IN_CARD_APR, estimated: true } : { apr: c.apr, estimated: false };
}

/** A loan's rate for the math, and whether it's a stand-in. */
export function loanRateOf(l: { rate: number | null }): { rate: number; estimated: boolean } {
  return l.rate == null ? { rate: 0, estimated: true } : { rate: l.rate, estimated: false };
}

export interface MissingValueNote {
  /** warning: what you must pay is understated; info: an estimate. */
  tone: "warning" | "info";
  text: string;
}

const list = (names: string[]) => (names.length <= 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const itThey = (names: string[], it: string, they: string) => (names.length === 1 ? it : they);

const MUST_PAY_PREFIX = { loan: "Add the monthly payment for ", bill: "Add the amount for " } as const;

/** A plan note about an amount left out of Must pay (a loan payment or bill amount not added yet). */
export const isMustPayNote = (text: string) => text.startsWith(MUST_PAY_PREFIX.loan) || text.startsWith(MUST_PAY_PREFIX.bill);

/** Plain-English notes about values still to add that change the plan, most important first. */
export function missingValueNotes(input: {
  cards: { name: string; apr: number | null; creditLimitCents: number | null }[];
  loans: { name: string; rate: number | null; monthlyPaymentCents: number | null }[];
  bills: { name: string; amountCents: number | null }[];
}): MissingValueNote[] {
  const names = <T extends { name: string }>(rows: T[], missing: (r: T) => boolean) => rows.filter(missing).map((r) => r.name);
  const loanPayment = names(input.loans, (l) => l.monthlyPaymentCents == null);
  const billAmount = names(input.bills, (b) => b.amountCents == null);
  const cardApr = names(input.cards, (c) => c.apr == null);
  const loanRate = names(input.loans, (l) => l.rate == null && l.monthlyPaymentCents != null);
  const cardLimit = names(input.cards, (c) => c.creditLimitCents == null);

  const out: MissingValueNote[] = [];
  if (loanPayment.length)
    out.push({ tone: "warning", text: `${MUST_PAY_PREFIX.loan}${list(loanPayment)}. Until then ${itThey(loanPayment, "it isn't", "they aren't")} in what you must pay.` });
  if (billAmount.length) out.push({ tone: "warning", text: `${MUST_PAY_PREFIX.bill}${list(billAmount)}. Until then ${itThey(billAmount, "it isn't", "they aren't")} counted.` });
  if (cardApr.length) out.push({ tone: "info", text: `Estimate: no interest rate yet for ${list(cardApr)}, so the plan assumes ${(STAND_IN_CARD_APR * 100).toFixed(2)}%.` });
  if (loanRate.length) out.push({ tone: "info", text: `No interest rate yet for ${list(loanRate)}, so the plan doesn't put extra money toward ${itThey(loanRate, "it", "them")}.` });
  if (cardLimit.length) out.push({ tone: "info", text: `No credit limit yet for ${list(cardLimit)}, so ${itThey(cardLimit, "it's", "they're")} left out of how much of your credit you use.` });
  return out;
}
