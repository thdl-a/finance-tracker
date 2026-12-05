import { describe, expect, it } from "vitest";
import { activePromo, buildDebts, effectiveApr, estimateCardMinimum, summarizeDebts } from "./debt";

describe("estimateCardMinimum", () => {
  it("floors at $25 and caps at balance", () => {
    expect(estimateCardMinimum(0, 0.2)).toBe(0);
    expect(estimateCardMinimum(1000, 0.2)).toBe(1000);
    expect(estimateCardMinimum(100000, 0.24)).toBe(3000);
    expect(estimateCardMinimum(50000, 0.2)).toBe(2500);
  });
});

describe("promo handling", () => {
  const promo = { kind: "intro_apr", promoApr: 0, endsOn: "2027-03-01" };
  it("detects active promo", () => {
    expect(activePromo([promo], "2026-12-04")).toBe(promo);
    expect(activePromo([promo], "2027-03-02")).toBeUndefined();
    expect(activePromo([{ ...promo, completed: true }], "2026-12-04")).toBeUndefined();
    expect(activePromo([{ kind: "signup_bonus", promoApr: null, endsOn: null }], "2026-12-04")).toBeUndefined();
  });
  it("uses promo apr with a note, else regular", () => {
    const e = effectiveApr(0.25, [promo], "2026-12-04");
    expect(e.apr).toBe(0);
    expect(e.note).toContain("Mar 1, 2027");
    expect(effectiveApr(0.25, [], "2026-12-04")).toEqual({ apr: 0.25 });
  });
});

describe("buildDebts / summarizeDebts", () => {
  const o = {
    cards: [
      { id: 1, apr: 0.2, minPaymentCents: 3000, account: { name: "A", balanceCents: 100000 }, promotions: [] },
      { id: 2, apr: 0.3, minPaymentCents: null, account: { name: "B", balanceCents: 0 }, promotions: [] },
      { id: 3, apr: 0.3, minPaymentCents: null, account: { name: "C", balanceCents: 200000 }, promotions: [] },
    ],
    loans: [{ id: 1, rate: 0.05, monthlyPaymentCents: 20000, extraPaymentCents: 5000, account: { name: "L", balanceCents: 1000000 } }],
  } as unknown as Parameters<typeof buildDebts>[0];
  const debts = buildDebts(o, "2026-12-04");
  it("skips zero balances and estimates missing minimums", () => {
    expect(debts.map((d) => d.id)).toEqual(["card-1", "card-3", "loan-1"]);
    expect(debts[1].minPaymentCents).toBe(7000);
    expect(debts[1].notes.length).toBe(1);
  });
  it("summarizes", () => {
    const s = summarizeDebts(debts);
    expect(s.totalCents).toBe(1300000);
    expect(s.minimumsCents).toBe(3000 + 7000 + 20000);
    expect(s.defaultBudgetCents).toBe(35000);
    expect(s.weightedApr).toBeCloseTo((0.2 * 100000 + 0.3 * 200000 + 0.05 * 1000000) / 1300000);
  });
  it("handles empty", () => {
    expect(summarizeDebts([])).toMatchObject({ totalCents: 0, weightedApr: 0 });
  });
});

describe("split card balances", () => {
  it("splits a card into promo segments plus the regular balance", () => {
    const debts = buildDebts(
      {
        cards: [
          {
            id: 9,
            apr: 0.25,
            minPaymentCents: 10_000,
            account: { name: "Store", balanceCents: 300_000 },
            promotions: [
              { id: 1, kind: "balance_transfer", promoApr: 0, endsOn: "2027-06-04", balanceCents: 100_000 },
              { id: 2, kind: "deferred_interest", promoApr: 0, endsOn: "2027-06-04", balanceCents: 60_000, originalAmountCents: 120_000, purchasedOn: "2026-06-04", retroApr: 0.3 },
            ],
          },
        ],
        loans: [],
      } as never,
      "2026-12-04",
    );
    expect(debts.map((d) => d.balanceCents)).toEqual([100_000, 60_000, 140_000]);
    const [bt, deferred, rest] = debts;
    expect(bt).toMatchObject({ apr: 0, promoMonths: 6, afterPromoApr: 0.25 });
    expect(deferred).toMatchObject({ promoMonths: 6, afterPromoApr: 0.3, deferredInterestCents: 36_000, minPaymentCents: 10_000 });
    expect(rest).toMatchObject({ apr: 0.25, name: "Store – purchases" });
    expect(deferred.notes.join(" ")).toMatch(/back-interest/);
  });
});

describe("student loan details", () => {
  it("IDR/PSLF loans get no extra payments; the extra goes elsewhere", async () => {
    const { planPayoff } = await import("@/core/payoff");
    const debts = buildDebts(
      {
        cards: [],
        loans: [
          { id: 1, rate: 0.068, monthlyPaymentCents: 20_000, extraPaymentCents: 5_000, repaymentPlan: "income_driven", pursuingPslf: true, rateType: "fixed", account: { name: "Federal", balanceCents: 1_000_000 } },
          { id: 2, rate: 0.05, monthlyPaymentCents: 30_000, extraPaymentCents: 0, repaymentPlan: null, pursuingPslf: false, rateType: "variable", account: { name: "Private", balanceCents: 500_000 } },
        ],
      } as never,
      "2026-12-04",
    );
    const [fed, priv] = debts;
    expect(fed).toMatchObject({ noExtra: true, extraPaymentCents: 0 });
    expect(fed.notes.join(" ")).toMatch(/PSLF/);
    expect(priv.notes.join(" ")).toMatch(/Variable rate/);
    // Avalanche would target the 6.8% federal loan, but it's minimum-only, so the extra goes to the private loan.
    const plan = planPayoff(debts, 100_000, "avalanche");
    expect(plan.order[0].name).toBe("Private");
  });
});
