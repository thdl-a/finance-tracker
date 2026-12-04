import { describe, expect, it } from "vitest";
import { paymentToPayOffBy, planPayoff, type Debt } from "./payoff";
import { monthlyNetWorth } from "./networth";

const card: Debt = { id: 1, name: "Card", balanceCents: 120000, apr: 0.24, minPaymentCents: 3000 };

describe("paymentToPayOffBy", () => {
  it("is the smallest payment that clears in time", () => {
    const pay = paymentToPayOffBy(card, 12)!;
    const ok = planPayoff([{ ...card, minPaymentCents: 0 }], pay, "avalanche");
    const short = planPayoff([{ ...card, minPaymentCents: 0 }], pay - 1, "avalanche");
    expect(ok.feasible && ok.months <= 12).toBe(true);
    expect(short.feasible && short.months <= 12).toBe(false);
  });
  it("one month needs balance plus interest", () => {
    expect(paymentToPayOffBy(card, 1)).toBe(120000 + 2400);
  });
  it("0% promo needs balance / months", () => {
    const promo = { ...card, apr: 0, promoMonths: 6, afterPromoApr: 0.25 };
    expect(paymentToPayOffBy(promo, 6)).toBe(20000);
    expect(paymentToPayOffBy(promo, 12)!).toBeGreaterThan(10000);
  });
  it("rejects <1 month and handles zero balance", () => {
    expect(paymentToPayOffBy(card, 0)).toBeNull();
    expect(paymentToPayOffBy({ ...card, balanceCents: 0 }, 6)).toBe(0);
  });
});

describe("monthlyNetWorth", () => {
  const accts = [{ id: 1, isLiability: false }, { id: 2, isLiability: true }];
  const snaps = [
    { accountId: 1, asOf: "2026-10-15", balanceCents: 1000 },
    { accountId: 2, asOf: "2026-10-15", balanceCents: 400 },
    { accountId: 1, asOf: "2026-12-01", balanceCents: 1500 },
  ];
  it("one point per month-end from first snapshot, carrying forward", () => {
    const s = monthlyNetWorth(accts, snaps, "2026-12-04");
    expect(s.map((p) => p.date)).toEqual(["2026-10-31", "2026-11-30", "2026-12-04"]);
    expect(s.map((p) => p.netWorthCents)).toEqual([600, 600, 1100]);
    expect(s[2].debtCents).toBe(400);
  });
  it("empty without snapshots; capped at 24", () => {
    expect(monthlyNetWorth(accts, [], "2026-12-04")).toEqual([]);
    expect(monthlyNetWorth(accts, [{ accountId: 1, asOf: "2000-01-01", balanceCents: 1 }], "2026-12-04")).toHaveLength(24);
  });
});

describe("deferred interest", () => {
  it("charges back-interest only if the balance isn't cleared in time", async () => {
    const { planPayoff, deferredInterestCharge, paymentToPayOffBy } = await import("./payoff");
    const charge = deferredInterestCharge(120_000, 0.3, 12); // $1,200 at 30% for 12 months
    expect(charge).toBe(36_000);
    const debt = { id: "d", name: "Store", balanceCents: 60_000, apr: 0, minPaymentCents: 0, promoMonths: 6, afterPromoApr: 0.3, deferredInterestCents: charge };
    const onTime = planPayoff([debt], 10_000, "avalanche");
    expect(onTime.totalInterestCents).toBe(0);
    const late = planPayoff([debt], 5_000, "avalanche");
    expect(late.totalInterestCents).toBeGreaterThanOrEqual(charge);
    expect(paymentToPayOffBy(debt, 6)).toBe(10_000);
  });
});
