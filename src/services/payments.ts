/**
 * "Mark paid": record a card, loan or bill payment and move the money, as one undoable change. The
 * paying account goes down; so does what's owed on the card or loan (a loan by the part that isn't
 * interest). The plan then shows that due date as paid, or what's left of it.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges, type Recorder } from "@/db/history";
import { accounts, balanceSnapshots, creditCards, loans, payments, PAYMENT_KINDS, recurringExpenses } from "@/db/schema";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { loanRateOf } from "@/core/stand-ins";
import type { PayFrom } from "@/components/mark-paid";
import type { Overview } from "./overview";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const PaymentInput = z.object({
  kind: z.enum(PAYMENT_KINDS),
  /** The card's, loan's or bill's own id. */
  id: z.number().int(),
  dueOn: isoDate,
  paidOn: isoDate,
  amountCents: z.number().int().min(1),
  /** The bank account it came out of; null = not from an account in the app. */
  fromAccountId: z.number().int().nullable(),
});
export type PaymentInput = z.input<typeof PaymentInput>;

/** Accounts a payment can come out of. */
export const PAY_FROM_TYPES = new Set(["checking", "savings", "hysa"]);

/** The latest balance; with `entered`, the latest one the user entered (not written for a payment). */
async function latestSnapshot(db: Recorder["db"], accountId: number, entered = false) {
  const [row] = await db
    .select()
    .from(balanceSnapshots)
    .where(entered ? and(eq(balanceSnapshots.accountId, accountId), isNull(balanceSnapshots.paymentId)) : eq(balanceSnapshots.accountId, accountId))
    .orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.id))
    .limit(1);
  return row ?? null;
}

type Moved = { name: string; balanceCents: number } | { name: string; skippedNewer: string; fromBank: boolean } | null;

/**
 * Change an account's balance from its latest one, as of the day paid (or the latest balance's date, if
 * later, so it stays the latest). Left alone when no balance was ever entered, or when the user entered
 * one after the day paid: that one already includes this payment. Balances written for other payments
 * don't count as entered, so payments marked in any order all come off. A balance from bank sync counts
 * as entered: one dated after the day paid is the bank's own newer figure; one from the same day (e.g.
 * this morning's sync) predates the payment, so the payment still comes off it.
 */
async function move(rec: Recorder, paymentId: number, account: { id: number; name: string }, paidOn: string, next: (balanceCents: number) => number): Promise<Moved> {
  const snap = await latestSnapshot(rec.db, account.id);
  if (!snap) return null;
  const entered = await latestSnapshot(rec.db, account.id, true);
  if (entered && entered.asOf > paidOn) return { name: account.name, skippedNewer: entered.asOf, fromBank: entered.source === "sync" };
  const balanceCents = next(snap.balanceCents);
  if (balanceCents !== snap.balanceCents) await rec.insert(balanceSnapshots, { accountId: account.id, asOf: snap.asOf > paidOn ? snap.asOf : paidOn, balanceCents, paymentId });
  return { name: account.name, balanceCents };
}

/** Record a payment marked paid. Returns the history entry (for Undo) and a sentence saying what changed. */
export async function recordPayment(db: DB, input: PaymentInput): Promise<{ batchId: number; message: string }> {
  const v = PaymentInput.parse(input);
  const gone = "That isn't there anymore. Refresh the page and try again.";

  let name: string;
  let target: { id: number; name: string } | null = null;
  let loanRate = 0;
  if (v.kind === "card") {
    const [row] = await db.select({ accountId: creditCards.accountId, name: accounts.name }).from(creditCards).innerJoin(accounts, eq(accounts.id, creditCards.accountId)).where(eq(creditCards.id, v.id));
    if (!row) throw new Error(gone);
    name = row.name;
    target = { id: row.accountId, name: row.name };
  } else if (v.kind === "loan") {
    const [row] = await db.select({ accountId: loans.accountId, name: accounts.name, rate: loans.rate }).from(loans).innerJoin(accounts, eq(accounts.id, loans.accountId)).where(eq(loans.id, v.id));
    if (!row) throw new Error(gone);
    name = row.name;
    target = { id: row.accountId, name: row.name };
    loanRate = loanRateOf(row).rate;
  } else {
    const [row] = await db.select({ name: recurringExpenses.name }).from(recurringExpenses).where(eq(recurringExpenses.id, v.id));
    if (!row) throw new Error(gone);
    name = row.name;
  }

  let from: { id: number; name: string } | null = null;
  if (v.fromAccountId != null) {
    const [acct] = await db.select().from(accounts).where(and(eq(accounts.id, v.fromAccountId), eq(accounts.archived, false)));
    if (!acct || !PAY_FROM_TYPES.has(acct.type)) throw new Error("Paid from: pick a checking or savings account.");
    from = { id: acct.id, name: acct.name };
  }

  const amount = v.amountCents;
  const { result, batchId } = await recordChanges(db, `Paid ${name}: ${formatMoney(amount)}`, async (rec) => {
    const payment = await rec.insert(payments, {
      kind: v.kind,
      creditCardId: v.kind === "card" ? v.id : null,
      loanId: v.kind === "loan" ? v.id : null,
      recurringExpenseId: v.kind === "bill" ? v.id : null,
      dueOn: v.dueOn,
      paidOn: v.paidOn,
      amountCents: amount,
      fromAccountId: from?.id ?? null,
    });
    const bank = from ? await move(rec, payment.id, from, v.paidOn, (b) => b - amount) : null;
    // A loan payment pays the month's interest first; only the rest lowers what's owed.
    const owed = target
      ? await move(rec, payment.id, target, v.paidOn, (b) => {
          if (v.kind !== "loan") return b - amount;
          const interest = Math.round((Math.max(0, b) * loanRate) / 12);
          return Math.max(0, b - Math.max(0, amount - interest));
        })
      : null;
    return { bank, owed };
  });

  const parts = [`Marked ${name} paid: ${formatMoney(amount)}.`];
  for (const [m, what] of [
    [result.bank, "now has"],
    [result.owed, "now owes"],
  ] as const) {
    if (!m) continue;
    if ("balanceCents" in m) parts.push(`${m.name} ${what} ${formatMoney(what === "now owes" ? Math.max(0, m.balanceCents) : m.balanceCents)}.`);
    else if (m.fromBank) parts.push(`${m.name} wasn't changed: it uses your bank's newer balance from ${formatDate(m.skippedNewer)}.`);
    else parts.push(`${m.name} wasn't changed: the balance you entered on ${formatDate(m.skippedNewer)} is newer.`);
  }
  return { batchId, message: parts.join(" ") };
}

/** Accounts a payment can come from (checking first), and each bill's own account when it's one of them. */
export function payFromOf(o: Overview, today: string): PayFrom {
  const accounts = o.accounts
    .filter((a) => PAY_FROM_TYPES.has(a.type))
    .sort((a, b) => Number(b.type === "checking") - Number(a.type === "checking") || a.name.localeCompare(b.name))
    .map((a) => ({ id: a.id, name: a.name }));
  const ids = new Set(accounts.map((a) => a.id));
  const defaultFor: Record<string, number> = {};
  for (const r of o.recurring) if (r.paidWithAccountId != null && ids.has(r.paidWithAccountId)) defaultFor[`bill:${r.id}`] = r.paidWithAccountId;
  return { accounts, defaultFor, defaultId: accounts[0]?.id ?? null, today };
}
