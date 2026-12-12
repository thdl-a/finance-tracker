/** Read model for setup lists and the balance-update screen. */
import { gte } from "drizzle-orm";
import type { DB } from "@/db/client";
import {
  accounts,
  balanceSnapshots,
  cardProducts,
  cardPromotions,
  creditCards,
  incomeSources,
  loans,
  payments,
  recurringExpenses,
  retirementSettings,
  savingsGoals,
} from "@/db/schema";
import { latestBalances } from "@/core/networth";
import { addDays, today, type ISODate } from "@/core/dates";
import { resolvePayStrategy, type PaymentMade } from "@/core/statements";
import { cardAprOf } from "@/core/stand-ins";

/** Payments marked paid for due dates this far back still matter (a statement due last month, a late payment). */
export const PAYMENTS_LOOKBACK_DAYS = 70;

/** `now`: the date to work out Automatic pay settings for (today unless a plan is built for another date). */
export async function loadOverview(db: DB, now: ISODate = today()) {
  const [accts, snaps, cards, products, promos, loanRows, retire, income, recurringRows, goals, paid] = await Promise.all([
    db.select().from(accounts),
    db.select().from(balanceSnapshots),
    db.select().from(creditCards),
    db.select().from(cardProducts),
    db.select().from(cardPromotions),
    db.select().from(loans),
    db.select().from(retirementSettings),
    db.select().from(incomeSources),
    db.select().from(recurringExpenses),
    db.select().from(savingsGoals),
    db.select().from(payments).where(gte(payments.dueOn, addDays(now, -PAYMENTS_LOOKBACK_DAYS))),
  ]);
  /** Payments marked paid toward one card, loan or bill. */
  const paidFor = (key: "creditCardId" | "loanId" | "recurringExpenseId", id: number): PaymentMade[] =>
    paid.filter((p) => p[key] === id).map((p) => ({ dueOn: p.dueOn, paidOn: p.paidOn, amountCents: p.amountCents }));
  const recurring = recurringRows.map((r) => ({ ...r, payments: paidFor("recurringExpenseId", r.id) }));
  const latest = latestBalances(snaps);
  const productById = new Map(products.map((p) => [p.id, p]));
  const live = accts.filter((a) => !a.archived);
  const withBal = live.map((a) => {
    const snap = latest.get(a.id);
    return {
      ...a,
      balanceCents: snap?.balanceCents ?? 0,
      asOf: snap?.asOf ?? null,
      /** Where the latest balance came from: bank sync, Mark paid, or typed in. Null if none yet. */
      balanceFrom: snap ? (snap.source === "sync" ? ("bank" as const) : snap.paymentId != null ? ("payment" as const) : ("entered" as const)) : null,
    };
  });
  const byAccount = new Map(withBal.map((a) => [a.id, a]));

  return {
    accounts: withBal,
    bankAccounts: withBal.filter((a) => ["checking", "savings", "hysa", "brokerage", "hsa", "asset"].includes(a.type)),
    cards: cards
      .filter((c) => byAccount.has(c.accountId))
      .map((c) => {
        const cardPromos = promos.filter((p) => p.creditCardId === c.id);
        return {
          ...c,
          /** What the user picked (Automatic unless they chose). */
          payStrategySetting: c.payStrategy ?? "auto",
          /** How it's paid today: Automatic worked out from the card's rates. */
          payStrategy: resolvePayStrategy(c.payStrategy, cardAprOf(c).apr, cardPromos, now),
          account: byAccount.get(c.accountId)!,
          product: c.cardProductId ? productById.get(c.cardProductId) : undefined,
          promotions: cardPromos,
          payments: paidFor("creditCardId", c.id),
        };
      }),
    loans: loanRows.filter((l) => byAccount.has(l.accountId)).map((l) => ({ ...l, account: byAccount.get(l.accountId)!, payments: paidFor("loanId", l.id) })),
    retirement: retire.filter((r) => byAccount.has(r.accountId)).map((r) => ({ ...r, account: byAccount.get(r.accountId)! })),
    income,
    recurring,
    goals,
    products: [...products].sort((a, b) => a.issuer.localeCompare(b.issuer) || a.name.localeCompare(b.name)),
  };
}
export type Overview = Awaited<ReturnType<typeof loadOverview>>;
