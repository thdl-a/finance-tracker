/** Dashboard read model: load the profile's data, run it through the engine. */
import type { DB } from "@/db/client";
import {
  accounts,
  balanceSnapshots,
  cardProducts,
  creditCards,
  incomeSources,
  loans,
  recurringExpenses,
  cardPromotions,
  rewardRules,
} from "@/db/schema";
import { latestBalances, monthlyNetWorth, netWorth, utilization } from "@/core/networth";
import { monthlyCashFlow } from "@/core/cashflow";
import { buildAlerts } from "@/core/alerts";
import { today as todayFn } from "@/core/dates";

export async function loadDashboard(db: DB, today = todayFn()) {
  const [accts, snaps, cards, products, loanRows, income, recurring, promos, rules] = await Promise.all([
    db.select().from(accounts),
    db.select().from(balanceSnapshots),
    db.select().from(creditCards),
    db.select().from(cardProducts),
    db.select().from(loans),
    db.select().from(incomeSources),
    db.select().from(recurringExpenses),
    db.select().from(cardPromotions),
    db.select().from(rewardRules),
  ]);
  const live = accts.filter((a) => !a.archived);
  const latest = latestBalances(snaps);
  const bal = (accountId: number) => latest.get(accountId)?.balanceCents ?? 0;
  const acctById = new Map(live.map((a) => [a.id, a]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const cardViews = cards
    .filter((c) => acctById.has(c.accountId))
    .map((c) => ({
      id: c.id,
      name: `${productById.get(c.cardProductId ?? -1)?.name ?? acctById.get(c.accountId)!.name} ••${c.last4}`,
      balanceCents: bal(c.accountId),
      creditLimitCents: c.creditLimitCents,
      apr: c.apr,
      dueDay: c.dueDay,
      autopay: c.autopay,
      minPaymentCents: c.minPaymentCents ?? 0,
    }));

  const nw = netWorth(live, snaps);
  const util = utilization(cardViews);
  const loanPayments = loanRows.reduce((s, l) => s + l.monthlyPaymentCents + l.extraPaymentCents, 0);
  const cardMins = cardViews.reduce((s, c) => s + (c.balanceCents > 0 ? c.minPaymentCents : 0), 0);

  const cashFlow = monthlyCashFlow({
    income: income
      .filter((i) => i.active && i.netPerPaycheckCents)
      .map((i) => ({ netPerPaycheckCents: i.netPerPaycheckCents!, payFrequency: i.payFrequency })),
    // Non-USD recurring amounts are converted on entry in a later phase; treat as USD for now.
    recurring: recurring.filter((r) => r.active).map((r) => ({ amountUsdCents: r.amountCents, frequency: r.frequency, kind: r.kind })),
    debtPaymentsCents: loanPayments + cardMins,
  });

  const cardById = new Map(cardViews.map((c) => [c.id, c]));
  const alerts = buildAlerts({
    today,
    cards: cardViews,
    activations: promos
      .filter((p) => p.kind === "activation" && p.startsOn && p.endsOn && cardById.has(p.creditCardId))
      .map((p) => ({
        ruleId: p.rewardRuleId ?? p.id,
        cardName: cardById.get(p.creditCardId)!.name,
        category: rules.find((r) => r.id === p.rewardRuleId)?.category ?? "bonus",
        startsOn: p.startsOn!,
        endsOn: p.endsOn!,
        activated: !!p.activated,
      })),
    promotions: promos.filter((p) => p.kind !== "activation").map((p) => ({
      id: p.id,
      cardName: cardById.get(p.creditCardId)?.name ?? "Card",
      kind: p.kind,
      endsOn: p.endsOn,
      spendTargetCents: p.spendTargetCents,
      spendProgressCents: p.spendProgressCents,
      completed: p.completed,
      cardBalanceCents: cardById.get(p.creditCardId)?.balanceCents,
    })),
    recurring: recurring.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, amountCents: r.amountCents, nextChargeOn: r.nextChargeOn })),
  });

  return {
    isEmpty: live.length === 0 && income.length === 0 && recurring.length === 0,
    netWorth: nw,
    netWorthSeries: monthlyNetWorth(live, snaps, today),
    utilization: util,
    cards: cardViews,
    loanCount: loanRows.length,
    cashFlow,
    alerts,
  };
}
