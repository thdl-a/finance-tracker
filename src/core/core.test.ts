import { describe, expect, it } from "vitest";
import { toCents, formatMoney } from "./money";
import { addMonths, billingCycleStart, quarterOf, nextDayOfMonth, monthlyEquivalent, rollForward, monthsBetween } from "./dates";
import { amortize, paymentForTerm, extraPaymentImpact } from "./amortization";
import { planPayoff, compareStrategies, type Debt } from "./payoff";
import { employerMatchAnnualCents, matchGap, projectBalance, requiredMonthlyContribution, rothGoalCheck, rothGoalStatus } from "./retirement";
import { netWorth, latestBalances, utilization } from "./networth";
import { monthlyCashFlow } from "./cashflow";
import { convert, crossRate, isStale } from "./fx";
import { bestCardsFor, estimateRewards, quoteCard, type CardForRewards } from "./rewards";
import { buildAlerts } from "./alerts";

describe("money", () => {
  it("parses common formats to cents", () => {
    expect(toCents("1,234.56")).toBe(123456);
    expect(toCents("$12")).toBe(1200);
    expect(toCents("(45.10)")).toBe(-4510);
    expect(toCents("-0.5")).toBe(-50);
    expect(toCents("12.345")).toBe(1235);
    expect(toCents(19.99)).toBe(1999);
    expect(() => toCents("abc")).toThrow();
  });
  it("formats", () => {
    expect(formatMoney(123456)).toBe("$1,234.56");
    expect(formatMoney(5000, "EUR")).toBe("€50.00");
  });
});

describe("dates", () => {
  it("clamps month-end", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
  });
  it("quarters", () => {
    expect(quarterOf("2026-12-04")).toEqual({ year: 2026, quarter: 4, start: "2026-10-01", end: "2026-12-31" });
  });
  it("next day of month", () => {
    expect(nextDayOfMonth("2026-12-04", 15)).toBe("2026-12-15");
    expect(nextDayOfMonth("2026-12-20", 15)).toBe("2027-01-15");
    expect(nextDayOfMonth("2027-02-10", 31)).toBe("2027-02-28");
  });
  it("monthly equivalents and rolling", () => {
    expect(monthlyEquivalent(200000, "biweekly")).toBe(433333);
    expect(monthlyEquivalent(12000, "annual")).toBe(1000);
    expect(rollForward("2026-01-15", "monthly", "2026-12-04")).toBe("2026-12-15");
    expect(monthsBetween("2026-01-15", "2026-03-14")).toBe(1);
  });
});

describe("amortization", () => {
  it("matches the standard payment formula ($10k, 6%, 60 mo = $193.33)", () => {
    expect(paymentForTerm(1_000_000, 0.06, 60)).toBe(19333);
  });
  it("pays off in 60 months with ~ $1,599.68 interest", () => {
    const r = amortize({ balanceCents: 1_000_000, annualRate: 0.06, paymentCents: 19333 });
    expect(r.paysOff).toBe(true);
    expect(r.months).toBe(60);
    expect(Math.abs(r.totalInterestCents - 159968)).toBeLessThan(50);
    expect(r.rows.at(-1)!.balanceCents).toBe(0);
  });
  it("detects payments that never cover interest", () => {
    const r = amortize({ balanceCents: 1_000_000, annualRate: 0.24, paymentCents: 10000 });
    expect(r.paysOff).toBe(false);
  });
  it("extra payments save time and interest", () => {
    const r = extraPaymentImpact({ balanceCents: 1_000_000, annualRate: 0.06, paymentCents: 19333 }, 10000);
    expect(r.monthsSaved).toBeGreaterThan(15);
    expect(r.interestSavedCents).toBeGreaterThan(40000);
  });
  it("dates the payoff", () => {
    const r = amortize({ balanceCents: 30000, annualRate: 0, paymentCents: 10000, firstPaymentDate: "2027-01-15" });
    expect(r.payoffDate).toBe("2027-03-15");
  });
});

describe("debt payoff strategies", () => {
  const debts: Debt[] = [
    { id: 1, name: "Small low-APR", balanceCents: 100_000, apr: 0.12, minPaymentCents: 3_000 },
    { id: 2, name: "Big high-APR", balanceCents: 500_000, apr: 0.27, minPaymentCents: 15_000 },
  ];
  it("snowball pays smallest first, avalanche highest APR first", () => {
    expect(planPayoff(debts, 60_000, "snowball").order[0].id).toBe(1);
    expect(planPayoff(debts, 60_000, "avalanche").order[0].id).toBe(2);
  });
  it("avalanche never costs more interest than snowball", () => {
    const c = compareStrategies(debts, 60_000);
    expect(c.avalanche.feasible && c.snowball.feasible).toBe(true);
    expect(c.interestSavedByAvalancheCents).toBeGreaterThanOrEqual(0);
  });
  it("flags budgets below minimums", () => {
    expect(planPayoff(debts, 10_000, "avalanche").feasible).toBe(false);
  });
});

describe("retirement", () => {
  it("computes employer match and missed match", () => {
    expect(employerMatchAnnualCents(10_000_000, 0.06, 0.5, 0.06)).toBe(300_000);
    expect(matchGap(10_000_000, 0.03, 1, 0.04).missedMatchCents).toBe(100_000);
  });
  it("required contribution reaches the goal", () => {
    const pmt = requiredMonthlyContribution(500_000, 5_000_000, 0.07, 120);
    const end = projectBalance({ startCents: 500_000, monthlyContributionCents: pmt, annualReturn: 0.07, months: 120 }).at(-1)!;
    expect(end.balanceCents).toBeGreaterThanOrEqual(5_000_000);
    expect(end.balanceCents - 5_000_000).toBeLessThan(200 * 120);
    expect(requiredMonthlyContribution(0, 120_000, 0, 12)).toBe(10_000);
  });
  it("roth goal feasibility respects the annual limit", () => {
    const base = { startCents: 0, annualReturn: 0.07, annualLimitCents: 700_000, contributedThisYearCents: 0, monthsLeftThisYear: 12 };
    expect(rothGoalCheck({ ...base, goalCents: 5_000_000, months: 120 }).feasible).toBe(true);
    expect(rothGoalCheck({ ...base, goalCents: 50_000_000, months: 60 }).feasible).toBe(false);
  });
});

describe("net worth & utilization", () => {
  const accounts = [
    { id: 1, isLiability: false },
    { id: 2, isLiability: true },
  ];
  const snaps = [
    { accountId: 1, asOf: "2026-11-01", balanceCents: 500_000 },
    { accountId: 1, asOf: "2026-12-01", balanceCents: 600_000 },
    { accountId: 2, asOf: "2026-11-15", balanceCents: 100_000 },
  ];
  it("uses the latest snapshot as of a date", () => {
    expect(latestBalances(snaps).get(1)!.balanceCents).toBe(600_000);
    expect(netWorth(accounts, snaps).netWorthCents).toBe(500_000);
    expect(netWorth(accounts, snaps, "2026-11-10").netWorthCents).toBe(500_000);
    expect(netWorth(accounts, snaps, "2026-11-20").netWorthCents).toBe(400_000);
  });
  it("utilization", () => {
    const u = utilization([
      { id: 1, balanceCents: 30_000, creditLimitCents: 100_000 },
      { id: 2, balanceCents: 0, creditLimitCents: 100_000 },
    ]);
    expect(u.overall).toBeCloseTo(0.15);
  });
});

describe("cash flow", () => {
  it("nets income against recurring, debt and savings", () => {
    const cf = monthlyCashFlow({
      income: [{ netPerPaycheckCents: 240_000, payFrequency: "biweekly" }],
      recurring: [
        { amountUsdCents: 1_599, frequency: "monthly", kind: "subscription" },
        { amountUsdCents: 180_000, frequency: "monthly", kind: "bill" },
      ],
      debtPaymentsCents: 50_000,
      savingsContributionsCents: 50_000,
    });
    expect(cf.incomeCents).toBe(520_000);
    expect(cf.leftoverCents).toBe(520_000 - 1_599 - 180_000 - 50_000 - 50_000);
  });
});

describe("fx", () => {
  const rates = { USD: 1, CAD: 1.4, GBP: 0.8, EUR: 0.9 };
  it("converts directly and across non-USD pairs", () => {
    expect(convert(10_000, "USD", "CAD", rates)).toBe(14_000);
    expect(convert(14_000, "CAD", "USD", rates)).toBe(10_000);
    expect(convert(10_000, "CAD", "GBP", rates)).toBe(5_714);
    expect(crossRate("GBP", "EUR", rates)).toBeCloseTo(1.125);
  });
  it("staleness", () => {
    expect(isStale("2026-12-04T00:00:00Z", new Date("2026-12-04T03:00:00Z"), 2 * 3600_000)).toBe(true);
  });
});

describe("rewards", () => {
  const rotating: CardForRewards = {
    id: 1,
    name: "Rotator",
    baseRate: 0.01,
    centsPerPoint: 1,
    rules: [
      { id: 10, category: "groceries", rate: 0.05, capCents: 150_000, capPeriod: "quarter", startsOn: "2027-01-01", endsOn: "2027-03-31", requiresActivation: true },
    ],
  };
  const flat: CardForRewards = { id: 2, name: "Flat 2%", baseRate: 0.02, centsPerPoint: 1, rules: [] };
  const points: CardForRewards = {
    id: 3,
    name: "Points",
    baseRate: 0.01,
    centsPerPoint: 1.5,
    rules: [{ id: 30, category: "dining", rate: 0.03 }],
  };

  it("un-activated rotating bonus nudges but does not win", () => {
    const q = quoteCard(rotating, "groceries", "2027-02-01");
    expect(q.needsActivation).toBe(true);
    expect(q.valueRate).toBe(0.01);
    expect(bestCardsFor([rotating, flat], "groceries", "2027-02-01")[0].cardId).toBe(2);
  });
  it("activated rotating bonus wins within its quarter", () => {
    const activated = { ...rotating, activatedRuleIds: new Set([10]) };
    expect(bestCardsFor([activated, flat], "groceries", "2027-02-01")[0].cardId).toBe(1);
    expect(bestCardsFor([activated, flat], "groceries", "2027-04-01")[0].cardId).toBe(2);
  });
  it("points valued at cents-per-point", () => {
    expect(quoteCard(points, "dining", "2027-01-01").valueRate).toBeCloseTo(0.045);
  });
  it("caps: spend above the quarterly cap earns base", () => {
    const activated = { ...rotating, activatedRuleIds: new Set([10]) };
    const earned = estimateRewards(
      [activated],
      [
        { date: "2027-01-10", amountUsdCents: 100_000, category: "groceries", cardId: 1 },
        { date: "2027-02-10", amountUsdCents: 100_000, category: "groceries", cardId: 1 },
      ],
    );
    expect(earned.get(1)).toBe(150_000 * 0.05 + 50_000 * 0.01);
    expect(estimateRewards([rotating], [{ date: "2027-01-10", amountUsdCents: 200_000, category: "groceries", cardId: 1 }]).get(1)).toBe(2_000);
  });
  it("cap exhausted → falls back to base", () => {
    const activated = { ...rotating, activatedRuleIds: new Set([10]) };
    expect(quoteCard(activated, "groceries", "2027-02-01", { spent: () => 150_000 }).valueRate).toBe(0.01);
  });
});

describe("rewards: billing cycles, top category, shared caps", () => {
  it("billing cycle starts the day after the statement closes", () => {
    expect(billingCycleStart("2027-01-20", 15)).toBe("2027-01-16");
    expect(billingCycleStart("2027-01-10", 15)).toBe("2026-12-16");
    expect(billingCycleStart("2027-03-05", 31)).toBe("2027-03-01");
  });

  const customCash: CardForRewards = {
    id: 5,
    name: "Custom Cash",
    baseRate: 0.01,
    centsPerPoint: 1,
    statementDay: 15,
    rules: [
      { id: 50, kind: "top_category", category: "top_eligible", eligibleCategories: ["dining", "gas", "groceries"], rate: 0.05, capCents: 50_000, capPeriod: "billing_cycle" },
    ],
  };

  it("top category earns 5% only on the winning category, capped per cycle", () => {
    const earned = estimateRewards(
      [customCash],
      [
        { date: "2027-01-16", amountUsdCents: 30_000, category: "dining", cardId: 5 },
        { date: "2027-01-20", amountUsdCents: 40_000, category: "dining", cardId: 5 },
        { date: "2027-01-21", amountUsdCents: 20_000, category: "gas", cardId: 5 },
        // next cycle: gas wins
        { date: "2027-02-16", amountUsdCents: 10_000, category: "gas", cardId: 5 },
      ],
    );
    // Cycle 1: dining 700 → 500 @5% + 200 @1%; gas 200 @1%. Cycle 2: gas 100 @5%.
    expect(earned.get(5)).toBe(50_000 * 0.05 + 20_000 * 0.01 + 20_000 * 0.01 + 10_000 * 0.05);
  });

  it("quote respects the current leader", () => {
    const ctx = { topCategory: () => "dining" };
    expect(quoteCard(customCash, "dining", "2027-01-20", ctx).valueRate).toBe(0.05);
    expect(quoteCard(customCash, "gas", "2027-01-20", ctx).valueRate).toBe(0.01);
    expect(quoteCard(customCash, "gas", "2027-01-20").note).toMatch(/if it ends up/);
  });

  it("capGroup shares one annual cap across rotating quarters", () => {
    const dividend: CardForRewards = {
      id: 6,
      name: "Dividend",
      baseRate: 0.01,
      centsPerPoint: 1,
      activatedRuleIds: new Set([60, 61]),
      rules: [
        { id: 60, kind: "rotating", category: "gas", rate: 0.05, capCents: 600_000, capPeriod: "year", capGroup: "div", startsOn: "2027-01-01", endsOn: "2027-03-31", requiresActivation: true },
        { id: 61, kind: "rotating", category: "dining", rate: 0.05, capCents: 600_000, capPeriod: "year", capGroup: "div", startsOn: "2027-04-01", endsOn: "2027-06-30", requiresActivation: true },
      ],
    };
    const earned = estimateRewards(
      [dividend],
      [
        { date: "2027-02-01", amountUsdCents: 500_000, category: "gas", cardId: 6 },
        { date: "2027-05-01", amountUsdCents: 300_000, category: "dining", cardId: 6 },
      ],
    );
    // 6,000 shared: 5,000 in Q1 + 1,000 in Q2 at 5%, remaining 2,000 at 1%.
    expect(earned.get(6)).toBe(600_000 * 0.05 + 200_000 * 0.01);
  });
});

describe("alerts", () => {
  it("raises activation, promo APR, payment and subscription alerts", () => {
    const alerts = buildAlerts({
      today: "2026-12-20",
      cards: [{ id: 1, name: "Freedom ••1234", balanceCents: 50_000, creditLimitCents: 100_000, dueDay: 25, autopay: false }],
      activations: [{ ruleId: 10, creditCardId: 1, cardName: "Freedom ••1234", activationUrl: "https://www.chasebonus.com", category: "groceries", startsOn: "2027-01-01", endsOn: "2027-03-31", activated: false }],
      promotions: [{ id: 5, cardName: "Freedom ••1234", kind: "intro_apr", endsOn: "2027-01-10", cardBalanceCents: 50_000 }],
      recurring: [{ id: 7, name: "Netflix", amountCents: 1_799, nextChargeOn: "2026-12-22" }],
    });
    const kinds = alerts.map((a) => a.kind);
    expect(kinds).toEqual(expect.arrayContaining(["activation", "intro_apr_ending", "payment_due", "subscription_charge", "utilization"]));
    expect(alerts[0].severity).not.toBe("info");
    // The activation alert carries what's needed to activate it from the alert.
    expect(alerts.find((x) => x.kind === "activation")?.activation).toEqual({ creditCardId: 1, startsOn: "2027-01-01", url: "https://www.chasebonus.com", label: "Freedom ••1234's bonus" });
  });
});

describe("reward state → quote context", () => {
  it("advice accounts for a cap already used up", async () => {
    const { rewardState, quoteContext, quoteCard } = await import("./rewards");
    const card = {
      id: 1,
      name: "R",
      baseRate: 0.01,
      centsPerPoint: 1,
      activatedRuleIds: new Set([10]),
      rules: [{ id: 10, kind: "rotating" as const, category: "gas", rate: 0.05, capCents: 150_000, capPeriod: "quarter" as const, startsOn: "2027-01-01", endsOn: "2027-03-31", requiresActivation: true }],
    };
    const state = rewardState([card], [{ date: "2027-01-05", amountUsdCents: 150_000, category: "gas", cardId: 1 }]);
    expect(quoteCard(card, "gas", "2027-02-01", quoteContext(state)).valueRate).toBe(0.01);
    expect(quoteCard(card, "gas", "2027-02-01").valueRate).toBe(0.05);
  });
});

describe("payoff with promo APR expiry", () => {
  it("charges interest only after the promo ends", () => {
    const base = { id: 1, name: "Promo", balanceCents: 300_000, minPaymentCents: 10_000 };
    const forever = planPayoff([{ ...base, apr: 0 }], 10_000, "avalanche");
    const expiring = planPayoff([{ ...base, apr: 0, promoMonths: 6, afterPromoApr: 0.24 }], 10_000, "avalanche");
    expect(forever.totalInterestCents).toBe(0);
    expect(expiring.totalInterestCents).toBeGreaterThan(0);
    expect(expiring.months).toBeGreaterThan(forever.months);
  });
});

describe("catch-up eligibility", () => {
  it("uses age at year end, with 60–63 super catch-up for 401(k)", async () => {
    const { catchUpEligibility } = await import("./retirement");
    expect(catchUpEligibility(null, 2026).k401).toBe("unknown");
    expect(catchUpEligibility(1977, 2026)).toEqual({ age: 49, k401: "none", ira: false });
    expect(catchUpEligibility(1976, 2026)).toEqual({ age: 50, k401: "standard", ira: true });
    expect(catchUpEligibility(1965, 2026)).toEqual({ age: 61, k401: "super", ira: true });
    expect(catchUpEligibility(1962, 2026)).toEqual({ age: 64, k401: "standard", ira: true });
  });
});

describe("IRA tax-year window", () => {
  it("keeps the prior year open until April 15", async () => {
    const { openIraTaxYears } = await import("./retirement");
    expect(openIraTaxYears("2027-02-10").map((y) => y.taxYear)).toEqual([2026, 2027]);
    expect(openIraTaxYears("2027-04-15").map((y) => y.taxYear)).toEqual([2026, 2027]);
    expect(openIraTaxYears("2027-04-16")).toEqual([{ taxYear: 2027, deadline: "2028-04-15" }]);
  });
});

describe("non-retroactive activation", () => {
  it("earns the bonus only from the activation date", async () => {
    const { rewardState } = await import("./rewards");
    const rule = { id: 7, kind: "rotating" as const, category: "dining", rate: 0.05, capCents: 150_000, capPeriod: "quarter" as const, startsOn: "2027-01-01", endsOn: "2027-03-31", requiresActivation: true };
    const card = (retro: boolean) => ({
      id: 1, name: "D", baseRate: 0.01, centsPerPoint: 1,
      rules: [{ ...rule, activationRetroactive: retro }],
      activatedRuleIds: new Set([7]),
      activatedOn: new Map([[7, "2027-02-01"]]),
    });
    const txns = [
      { date: "2027-01-15", amountUsdCents: 10_000, category: "dining", cardId: 1 },
      { date: "2027-02-15", amountUsdCents: 10_000, category: "dining", cardId: 1 },
    ];
    expect(rewardState([card(true)], txns).earned.get(1)).toBe(1_000);
    expect(rewardState([card(false)], txns).earned.get(1)).toBe(600);
  });
});

describe("rothGoalStatus", () => {
  const goal = { feasible: true, requiredMonthlyCents: 48_934 };
  it("within the limit is only possible, until the plan fills the year", () => {
    expect(rothGoalStatus(goal, 2026, 400_000, { taxYear: 2026, shortCents: 331_791 })).toBe("possible");
    expect(rothGoalStatus(goal, 2026, 400_000, null)).toBe("possible");
    expect(rothGoalStatus(goal, 2026, 400_000, { taxYear: 2025, shortCents: 0 })).toBe("possible");
    expect(rothGoalStatus(goal, 2026, 400_000, { taxYear: 2026, shortCents: 0 })).toBe("on_track");
  });
  it("on track once the year is full or nothing more is needed; out of reach above the limit", () => {
    expect(rothGoalStatus(goal, 2026, 0, null)).toBe("on_track");
    expect(rothGoalStatus({ feasible: true, requiredMonthlyCents: 0 }, 2026, 400_000, null)).toBe("on_track");
    expect(rothGoalStatus({ ...goal, feasible: false }, 2026, 0, null)).toBe("out_of_reach");
  });
});
