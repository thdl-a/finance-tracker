/**
 * What counts as spending. A bank row is "moved money", not spending, when it is:
 * - a transfer the bank already marked, or one between two of your own accounts (same amount out of
 *   one and into another within 3 days, e.g. a Zelle to yourself, a card payment seen on both sides);
 * - a balance transfer, a payment to a credit card, or a loan payment (by its wording or a loan's name);
 * - money coming into a bank account (pay, interest, cash back deposits);
 * - from a merchant you marked "Not spending".
 * Your choice on a single row wins over all of these. Refunds on a card still count (they lower spending),
 * and so does anything you typed in yourself.
 */
import { containsWord } from "./bills";
import { addDays, type ISODate } from "./dates";
import { merchantKey } from "./merchant-categories";

export type MovedReason = "transfer" | "own_accounts" | "balance_transfer" | "card_payment" | "loan_payment" | "money_in" | "not_spending" | "marked";

export const MOVED_LABEL: Record<MovedReason, string> = {
  transfer: "Transfer",
  own_accounts: "Between your accounts",
  balance_transfer: "Balance transfer",
  card_payment: "Card payment",
  loan_payment: "Loan payment",
  money_in: "Money in",
  not_spending: "Merchant marked not spending",
  marked: "Marked not spending",
};

/** A row's own choice: count it as spending, or as moved money. */
export type RowChoice = "spending" | "moved";

export interface KindTxn {
  id: number;
  date: ISODate;
  /** Positive = money out. */
  amountCents: number;
  merchant: string | null;
  description: string | null;
  isTransfer: boolean;
  accountId: number | null;
  source: string;
}

export interface KindContext {
  /** Account id → type ("checking", "credit_card"...). */
  accountTypes: Map<number, string>;
  /** Names that mark a loan payment (a loan's account name or lender). */
  loanPayees: string[];
  /** Merchant key → category or "not_spending". */
  merchantRules: Record<string, string>;
  /** Transaction id → your choice for that row. */
  rowChoices: Record<string, RowChoice>;
}

const BANK_TYPES = new Set(["checking", "savings", "hysa"]);

const BALANCE_TRANSFER = [/\bbal(?:ance)?\.?\s*(?:xfr|xfer|transfer)\b/, /\bxfr\b/];
const CARD_PAYMENT = [/\bpayment\s+to\b.*\bcard\b/, /\bcredit\s+card\s+(?:payment|pmt|pymt)\b/, /\bcrcardpmt\b/];
const LOAN_PAYMENT = [
  /\bstudent\s+(?:ln|loan)s?\b/,
  /\b(?:loan|mortgage)\s+(?:pmt|pymt|payment)\b/,
  /\b(?:navient|nelnet|mohela|aidvantage|edfinancial)\b/,
];

const PAIR_DAYS = 3;

function textOf(t: KindTxn) {
  return `${t.merchant ?? ""} ${t.description ?? ""}`.toLowerCase();
}

/**
 * Rows that are the two sides of a move between your own accounts: money out of a bank account and the
 * same amount into another of your accounts within 3 days. One-to-one, closest dates first.
 */
export function ownAccountPairs(txns: KindTxn[], accountTypes: Map<number, string>): Set<number> {
  const paired = new Set<number>();
  const imported = txns.filter((t) => t.source !== "manual" && t.accountId != null);
  const outs = imported
    .filter((t) => t.amountCents > 0 && BANK_TYPES.has(accountTypes.get(t.accountId!) ?? ""))
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
  const ins = imported.filter((t) => t.amountCents < 0);
  for (const o of outs) {
    let best: KindTxn | undefined;
    let bestGap = Infinity;
    for (const i of ins) {
      if (paired.has(i.id) || i.accountId === o.accountId || -i.amountCents !== o.amountCents) continue;
      const gap = Math.abs(Date.parse(o.date) - Date.parse(i.date)) / 86_400_000;
      if (gap <= PAIR_DAYS && gap < bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    if (best) {
      paired.add(o.id);
      paired.add(best.id);
    }
  }
  return paired;
}

/** Why each row is moved money; rows missing from the map count as spending. */
export function movedReasons(txns: KindTxn[], ctx: KindContext): Map<number, MovedReason> {
  const pairs = ownAccountPairs(txns, ctx.accountTypes);
  const payees = ctx.loanPayees.map((n) => n.toLowerCase().trim()).filter((n) => n.length >= 3);
  const out = new Map<number, MovedReason>();
  for (const t of txns) {
    const choice = ctx.rowChoices[String(t.id)];
    if (choice === "spending") continue;
    if (choice === "moved") {
      out.set(t.id, "marked");
      continue;
    }
    const r = reasonFor(t, pairs, payees, ctx);
    if (r) out.set(t.id, r);
  }
  return out;
}

function reasonFor(t: KindTxn, pairs: Set<number>, payees: string[], ctx: KindContext): MovedReason | null {
  if (t.isTransfer) return "transfer";
  if (ctx.merchantRules[merchantKey(t.merchant || t.description)] === "not_spending") return "not_spending";
  if (t.source === "manual") return null;
  if (pairs.has(t.id)) return "own_accounts";
  const text = textOf(t);
  if (BALANCE_TRANSFER.some((p) => p.test(text))) return "balance_transfer";
  if (CARD_PAYMENT.some((p) => p.test(text))) return "card_payment";
  if (LOAN_PAYMENT.some((p) => p.test(text)) || payees.some((n) => containsWord(text, n))) return "loan_payment";
  const type = t.accountId != null ? ctx.accountTypes.get(t.accountId) : undefined;
  if (t.amountCents < 0 && type && BANK_TYPES.has(type)) return "money_in";
  return null;
}

/** The days around a range that pairing needs to see both sides of a move. */
export function pairingWindow(from: ISODate, to: ISODate): { from: ISODate; to: ISODate } {
  return { from: addDays(from, -PAIR_DAYS), to: addDays(to, PAIR_DAYS) };
}
