/** Read model for setup lists and the balance-update screen. */
import type { DB } from "@/db/client";
import {
  accounts,
  balanceSnapshots,
  cardProducts,
  cardPromotions,
  creditCards,
  incomeSources,
  loans,
  recurringExpenses,
  retirementSettings,
  savingsGoals,
} from "@/db/schema";
import { latestBalances } from "@/core/networth";
import { today, type ISODate } from "@/core/dates";
import { resolvePayStrategy } from "@/core/statements";
import { cardAprOf } from "@/core/stand-ins";

/** `now`: the date to work out Automatic pay settings for (today unless a plan is built for another date). */
export async function loadOverview(db: DB, now: ISODate = today()) {
  const [accts, snaps, cards, products, promos, loanRows, retire, income, recurring, goals] = await Promise.all([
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
  ]);
  const latest = latestBalances(snaps);
  const productById = new Map(products.map((p) => [p.id, p]));
  const live = accts.filter((a) => !a.archived);
  const withBal = live.map((a) => ({ ...a, balanceCents: latest.get(a.id)?.balanceCents ?? 0, asOf: latest.get(a.id)?.asOf ?? null }));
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
        };
      }),
    loans: loanRows.filter((l) => byAccount.has(l.accountId)).map((l) => ({ ...l, account: byAccount.get(l.accountId)! })),
    retirement: retire.filter((r) => byAccount.has(r.accountId)).map((r) => ({ ...r, account: byAccount.get(r.accountId)! })),
    income,
    recurring,
    goals,
    products: [...products].sort((a, b) => a.issuer.localeCompare(b.issuer) || a.name.localeCompare(b.name)),
  };
}
export type Overview = Awaited<ReturnType<typeof loadOverview>>;
