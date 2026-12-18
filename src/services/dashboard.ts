/** Dashboard read model: load the profile's data, run it through the engine. */
import { categoryLabel } from "@/core/categories";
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
  retirementSettings,
  incomeChanges,
  payments,
} from "@/db/schema";
import { gte } from "drizzle-orm";
import { latestBalances, monthlyNetWorth, netWorth, utilization } from "@/core/networth";
import { monthlyCashFlow } from "@/core/cashflow";
import { buildAlerts } from "@/core/alerts";
import { addDays, today as todayFn } from "@/core/dates";
import { isLateActivation } from "@/core/rewards";
import { nextChargeDate, setAside } from "@/core/bills";
import { budgetsNeedingAttention } from "@/core/budgets";
import { cardMinimumDue, cardPaidTowardNext, nextDueDate, paidToward, resolvePayStrategy, splitPaymentCents, statementPayment } from "@/core/statements";
import { cardAprOf } from "@/core/stand-ins";
import { loadBudgetStatuses } from "./budgets";
import { vestingFor } from "./retirement";
import { loadRewards, type RewardsData } from "./rewards";
import { currentNetCents } from "./plan";
import { PAYMENTS_LOOKBACK_DAYS } from "./overview";

export async function loadDashboard(db: DB, today = todayFn()) {
  const [accts, snaps, cards, products, loanRows, income, recurring, promos, rules, retire, payChanges, paidRows] = await Promise.all([
    db.select().from(accounts),
    db.select().from(balanceSnapshots),
    db.select().from(creditCards),
    db.select().from(cardProducts),
    db.select().from(loans),
    db.select().from(incomeSources),
    db.select().from(recurringExpenses),
    db.select().from(cardPromotions),
    db.select().from(rewardRules),
    db.select().from(retirementSettings),
    db.select().from(incomeChanges),
    db.select().from(payments).where(gte(payments.dueOn, addDays(today, -PAYMENTS_LOOKBACK_DAYS))),
  ]);
  const paidFor = (key: "creditCardId" | "recurringExpenseId", id: number) =>
    paidRows.filter((p) => p[key] === id).map((p) => ({ dueOn: p.dueOn, paidOn: p.paidOn, amountCents: p.amountCents }));
  const live = accts.filter((a) => !a.archived);
  const latest = latestBalances(snaps);
  const bal = (accountId: number) => latest.get(accountId)?.balanceCents ?? 0;
  const acctById = new Map(live.map((a) => [a.id, a]));
  const productById = new Map(products.map((p) => [p.id, p]));

  const cardViews = cards
    .filter((c) => acctById.has(c.accountId))
    // An APR not added yet uses the stand-in (core/stand-ins); `aprEstimated` says so.
    .map((c) => ({ ...c, apr: cardAprOf(c).apr, aprEstimated: c.apr == null, cardPromos: promos.filter((p) => p.creditCardId === c.id) }))
    .map((c) => ({ ...c, strategy: resolvePayStrategy(c.payStrategy, c.apr, c.cardPromos, today) }))
    .map((c) => ({
      id: c.id,
      productId: c.cardProductId,
      name: `${acctById.get(c.accountId)!.name} ••${c.last4}`,
      balanceCents: bal(c.accountId),
      /** null = not added yet. */
      creditLimitCents: c.creditLimitCents,
      apr: c.apr,
      aprEstimated: c.aprEstimated,
      dueDay: c.dueDay,
      statementDay: c.statementDay,
      autopay: c.autopay,
      // What goes out each month toward the balance: the minimum, or (split) each 0% part's share.
      minPaymentCents:
        c.strategy === "split"
          ? splitPaymentCents({ promotions: c.cardPromos, dueDay: c.dueDay }, 0, nextDueDate({ ...c, balanceCents: bal(c.accountId) }, today) ?? today, today).installmentsCents
          : cardMinimumDue({ ...c, payStrategy: c.strategy, balanceCents: bal(c.accountId), promotions: c.cardPromos, today }),
      promotions: c.cardPromos,
      /** Paid on top every month (a one-time extra isn't part of the monthly picture). */
      monthlyExtraCents: c.extraPaymentUntil == null ? (c.extraPaymentCents ?? 0) : 0,
      statementBalanceCents: c.statementBalanceCents,
      statementDate: c.statementDate,
      statementFeesCents: c.statementFeesCents,
      payStrategy: c.strategy,
      annualFee: {
        feeCents: c.annualFeeCents ?? productById.get(c.cardProductId ?? -1)?.annualFeeCents ?? 0,
        feeMonth: c.annualFeeMonth,
        openedOn: c.openedOn,
      },
      payments: paidFor("creditCardId", c.id),
    }))
    .map((c) => {
      // Marked paid: the statement from the balance before the payment, with what's paid alongside.
      const paid = cardPaidTowardNext(c, c.payments, today);
      const sp = statementPayment({ ...c, balanceCents: paid.balanceBeforeCents, today });
      return { ...c, statementPayment: sp && { ...sp, paidCents: paid.dueDate === sp.dueDate ? paid.paidCents : 0 } };
    });

  const nw = netWorth(live, snaps);
  const util = utilization(cardViews);
  // Only loans still open and owing (archived or paid-off loans no longer take a payment). A payment
  // not added yet isn't counted; the plan says so.
  const loanPayments = loanRows
    .filter((l) => acctById.has(l.accountId) && bal(l.accountId) > 0 && l.monthlyPaymentCents != null)
    .reduce((s, l) => s + (l.monthlyPaymentCents ?? 0) + l.extraPaymentCents, 0);
  // Bills whose amount isn't added yet are left out of totals (the plan notes them).
  const pricedBills = recurring.filter((r): r is typeof r & { amountCents: number } => r.active && r.amountCents != null);
  // Cards paid in full each month only carry spending already counted elsewhere; minimum payers carry debt.
  const cardMins = cardViews.reduce((s, c) => s + (c.balanceCents > 0 && c.payStrategy !== "statement_full" ? Math.min(c.balanceCents, c.minPaymentCents + c.monthlyExtraCents) : 0), 0);

  const cashFlow = monthlyCashFlow({
    income: income
      .filter((i) => i.active && i.netPerPaycheckCents)
      .map((i) => ({ netPerPaycheckCents: currentNetCents(i, payChanges, today), payFrequency: i.payFrequency })),
    // Non-USD recurring amounts are converted on entry in a later phase; treat as USD for now.
    recurring: pricedBills.map((r) => ({ amountUsdCents: r.amountCents, frequency: r.frequency, kind: r.kind })),
    debtPaymentsCents: loanPayments + cardMins,
  });

  const cardById = new Map(cardViews.map((c) => [c.id, { ...c, activationUrl: productById.get(c.productId ?? -1)?.rotating?.activationUrl ?? null }]));
  const dueDayByAccount = new Map(cards.map((c) => [c.accountId, c.dueDay]));
  const alerts = buildAlerts({
    today,
    cards: cardViews,
    activations: activationGroups(promos, rules, cardById),
    promotions: promos.filter((p) => p.kind !== "activation").map((p) => ({
      id: p.id,
      cardName: cardById.get(p.creditCardId)?.name ?? "Card",
      kind: p.kind,
      endsOn: p.endsOn,
      spendTargetCents: p.spendTargetCents,
      spendProgressCents: p.spendProgressCents,
      completed: p.completed,
      cardBalanceCents: cardById.get(p.creditCardId)?.balanceCents,
      balanceCents: p.balanceCents,
      originalAmountCents: p.originalAmountCents,
      purchasedOn: p.purchasedOn,
      retroApr: p.retroApr,
      startsOn: p.startsOn,
    })),
    recurring: pricedBills.map((r) => {
      const nextChargeOn = nextChargeDate(r, dueDayByAccount.get(r.paidWithAccountId ?? -1), today);
      return { id: r.id, name: r.name, amountCents: r.amountCents, nextChargeOn, paidCents: nextChargeOn ? paidToward(paidFor("recurringExpenseId", r.id), nextChargeOn) : 0 };
    }),
    vesting: retire.flatMap((r) => {
      const a = acctById.get(r.accountId);
      const v = a?.type === "401k" ? vestingFor(r, today) : null;
      return a && v?.next ? [{ accountName: a.name, nextOn: v.next.on, nextPct: v.next.pct, unvestedCents: v.unvestedCents }] : [];
    }),
  });

  const activeBills = pricedBills.map((r) => ({ name: r.name, amountCents: r.amountCents, frequency: r.frequency, nextChargeOn: r.nextChargeOn }));
  const budgetStatuses = await loadBudgetStatuses(db, today.slice(0, 7));

  const thisQuarter = rotatingThisQuarter(rules, promos, cardViews, (await loadRewards(db, today)).views, today);
  return {
    thisQuarter,
    isEmpty: live.length === 0 && income.length === 0 && recurring.length === 0,
    netWorth: nw,
    netWorthSeries: monthlyNetWorth(live, snaps, today),
    utilization: util,
    cards: cardViews,
    loanCount: loanRows.length,
    cashFlow,
    alerts,
    setAside: setAside(activeBills, today),
    budgetAlerts: budgetsNeedingAttention(budgetStatuses),
    budgetCount: budgetStatuses.length,
  };
}

type PromoRow = typeof cardPromotions.$inferSelect;
type RuleRow = typeof rewardRules.$inferSelect;
const catLabel = categoryLabel;

/** One activation reminder per card per quarter (a quarter has several category rules). */
function activationGroups(promos: PromoRow[], rules: RuleRow[], cardById: Map<number, { name: string; activationUrl?: string | null }>) {
  const groups = new Map<string, { ruleId: number; creditCardId: number; activationUrl: string | null; cardName: string; categories: string[]; startsOn: string; endsOn: string; activated: boolean; activateBy: string | null; activationOpensOn: string | null; retroactive: boolean }>();
  for (const p of promos) {
    if (p.kind !== "activation" || !p.startsOn || !p.endsOn || !cardById.has(p.creditCardId)) continue;
    const rule = rules.find((r) => r.id === p.rewardRuleId);
    const key = `${p.creditCardId}|${p.startsOn}`;
    const g = groups.get(key) ?? {
      ruleId: p.rewardRuleId ?? p.id,
      creditCardId: p.creditCardId,
      activationUrl: cardById.get(p.creditCardId)!.activationUrl ?? null,
      cardName: cardById.get(p.creditCardId)!.name,
      categories: [],
      startsOn: p.startsOn,
      endsOn: p.endsOn,
      activated: true,
      activateBy: rule?.activateBy ?? null,
      activationOpensOn: rule?.activationOpensOn ?? null,
      retroactive: rule?.activationRetroactive ?? true,
    };
    g.categories.push(catLabel(rule?.category ?? "bonus"));
    g.activated &&= !!p.activated;
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({ ...g, category: g.categories.join(", ") }));
}

/** Current quarter's rotating categories for each rotating card held, for a one-line summary. */
function rotatingThisQuarter(rules: RuleRow[], promos: PromoRow[], cards: { id: number; name: string; productId: number | null }[], rewards: RewardsData["views"], today: string) {
  const out: {
    cardName: string;
    categories: string[];
    activated: boolean;
    activateBy: string | null;
    /** The day it was marked activated, and whether that was after the deadline (the bonus may not count). */
    activatedOn: string | null;
    activatedLate: boolean;
    /** Spending that earned the bonus so far, the most that can, and the day that starts over. Null: no cap. */
    usedCents: number | null;
    capCents: number | null;
    resetsOn: string | null;
  }[] = [];
  for (const c of cards) {
    const current = rules.filter((r) => r.kind === "rotating" && r.cardProductId === c.productId && r.startsOn! <= today && today <= r.endsOn!);
    if (!current.length) continue;
    const acts = promos.filter((p) => p.kind === "activation" && p.creditCardId === c.id && current.some((r) => r.id === p.rewardRuleId));
    const activated = !current[0].requiresActivation || (acts.length > 0 && acts.every((p) => p.activated));
    const activatedOn = activated ? (acts[0]?.activatedOn ?? null) : null;
    // A quarter's categories share one cap, so the first category's usage is the quarter's.
    const use = rewards.find((v) => v.card.id === c.id)?.capUsage.get(current[0].id);
    out.push({
      cardName: c.name,
      categories: current.map((r) => catLabel(r.category)),
      activated,
      activateBy: current[0].activateBy,
      activatedOn,
      activatedLate: isLateActivation(activatedOn, current[0].activateBy),
      usedCents: use?.usedCents ?? null,
      capCents: use?.capCents ?? null,
      resetsOn: use?.resetsOn ?? null,
    });
  }
  return out;
}
