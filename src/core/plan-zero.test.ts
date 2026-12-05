import { describe, expect, it } from "vitest";
import { buildPlan, DEFAULT_PLAN_SETTINGS, lastDueOnOrBefore, zeroPayoffDate, type PlanDebt, type PlanInput, type PlanScheduled } from "./plan";

const card = (over: Partial<PlanDebt> = {}): PlanDebt => ({
  id: "c1",
  name: "Card",
  cardName: "Card",
  balanceCents: 120_000,
  apr: 0,
  afterPromoApr: 0.2699,
  minPaymentCents: 3_500,
  dueDay: 19,
  promoId: 7,
  promoEndsOn: "2026-12-31",
  ...over,
});
const due = (over: Partial<PlanScheduled> = {}): PlanScheduled => ({ name: "Card", kind: "card", next: "2026-12-19", frequency: "monthly", amountCents: 3_500, laterAmountCents: 3_500, minimumCents: 3_500, detail: "Minimum due", ...over });

const base = (debt: PlanDebt, over: Partial<PlanInput> = {}): PlanInput => ({
  today: "2026-12-05",
  settings: { ...DEFAULT_PLAN_SETTINGS },
  income: [{ name: "Job", netPerPaycheckCents: 200_000, payFrequency: "biweekly", nextPayday: "2026-12-11" }],
  bills: [{ name: "Rent", amountCents: 150_000, frequency: "monthly" }],
  spending: { monthlyCents: 50_000, source: "history", detail: "avg" },
  debts: [debt],
  scheduled: [due({ next: `2026-12-${String(debt.dueDay ?? 19).padStart(2, "0")}` })],
  checking: { balanceCents: 400_000, minBalanceCents: 0, count: 1 },
  savings: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
  goals: [],
  match: null,
  k401: null,
  roth: null,
  ...over,
});

describe("payoff date for a 0% offer", () => {
  it("is the last due date on or before a month before the end", () => {
    expect(lastDueOnOrBefore("2027-05-31", 19)).toBe("2027-05-19");
    expect(lastDueOnOrBefore("2027-05-10", 19)).toBe("2027-04-19");
    expect(lastDueOnOrBefore("2027-02-28", 31)).toBe("2027-02-28");
    expect(zeroPayoffDate("2027-06-30", 19, "2026-12-05")).toEqual({ payoffBy: "2027-05-19", urgent: false });
  });
  it("when that has passed, is the next due date before the end (now)", () => {
    expect(zeroPayoffDate("2026-12-31", 19, "2026-12-05")).toEqual({ payoffBy: "2026-12-19", urgent: true });
    expect(zeroPayoffDate("2026-12-31", 2, "2026-12-05")).toEqual({ payoffBy: "2026-12-31", urgent: true });
  });
});

describe("0% offers in the plan", () => {
  it("ending this month: the whole balance is a must-pay on the next due date, with a heads-up", () => {
    const plan = buildPlan(base(card()), "paycheck");
    expect(plan.flags).toEqual(["Card 0% ends Dec 31, 2026: $1,200.00 left. Pay it off by Dec 19, 2026."]);
    const p = plan.periods[0]; // Dec 11 – Dec 24
    const line = p.fixed.find((f) => f.key === "payoff-c1")!;
    expect(line).toMatchObject({ label: "Pay off Card by Dec 19", amountCents: 120_000 });
    expect(p.fixed.some((f) => f.key === "minimums")).toBe(false); // the payoff replaces the minimum
    expect(p.dues.find((d) => d.name === "Card")).toMatchObject({ date: "2026-12-19", amountCents: 120_000 });
    // paid off: later periods don't owe it
    expect(plan.periods[1].fixed.some((f) => f.key.endsWith("c1"))).toBe(false);
    expect(plan.periods[2].dues.find((d) => d.name === "Card")).toMatchObject({ date: "2027-01-19", amountCents: null }); // new charges only
  });

  it("within 3 months: minimum + monthly set-aside, then the payoff a month early, flagged", () => {
    const debt = card({ balanceCents: 100_000, minPaymentCents: 2_500, dueDay: 15, promoEndsOn: "2027-02-28" });
    const plan = buildPlan(base(debt, { scheduled: [due({ next: "2026-12-15", amountCents: 2_500, laterAmountCents: 2_500, minimumCents: 2_500 })] }), "month");
    const z = plan.zeroOffers[0];
    expect(z).toMatchObject({ payoffBy: "2027-01-15", urgent: false, monthlyToClearCents: 50_000, setAsideMonthlyCents: 47_500 });
    expect(plan.flags[0]).toBe("Card 0% ends Feb 28, 2027: $1,000.00 left. Plan to pay it off by Jan 15, 2027.");

    const dec = plan.periods[0];
    expect(dec.fixed.find((f) => f.key === "setaside-c1")!.label).toBe("Set aside for Card payoff");
    expect(dec.fixed.find((f) => f.key === "minimums")!.items![0]).toMatchObject({ label: "Card", amountCents: 2_500 });
    expect(dec.fixed.find((f) => f.key === "minimums")!.items![0].detail).toContain("to clear it by Jan 15: $500.00 a month");
    expect(dec.dues.find((d) => d.name === "Card")).toMatchObject({ amountCents: 2_500 });
    expect(dec.dues.find((d) => d.name === "Card")!.detail).toContain("you'd need $500.00 a month");
    // no extra payments on it while the 0% lasts
    expect(dec.steps.some((s) => s.key.endsWith("c1"))).toBe(false);

    const jan = plan.periods[1];
    const saved = dec.fixed.find((f) => f.key === "setaside-c1")!.amountCents;
    const payoff = jan.fixed.find((f) => f.key === "payoff-c1")!;
    const decMinimum = dec.fixed.find((f) => f.key === "minimums")!.amountCents; // December's share of the minimum
    expect(payoff.amountCents).toBe(100_000 - decMinimum - saved); // the rest after the minimum and the set-aside
    expect(jan.dues.find((d) => d.name === "Card")).toMatchObject({ date: "2027-01-15", fromSavingsCents: saved });
  });

  it("later: just the minimum and the monthly figure, no heads-up yet", () => {
    const plan = buildPlan(base(card({ promoEndsOn: "2027-09-30" })), "paycheck");
    expect(plan.flags).toEqual([]);
    expect(plan.zeroOffers[0]).toMatchObject({ payoffBy: "2027-08-19", urgent: false, monthlyToClearCents: Math.ceil(120_000 / 9) });
    expect(plan.periods[0].dues.find((d) => d.name === "Card")!.detail).toBe("Minimum $35.00 · 0% ends Sep 30, 2027 · to clear it by Aug 19, 2027 you'd need $133.34 a month");
    // the set-aside shrinks what's left to save, not the balance
    expect(plan.periods[1].dues.length + plan.periods[2].dues.length).toBeGreaterThan(0);
  });

  it("already ended: an ordinary debt at the normal rate", () => {
    const plan = buildPlan(base(card({ promoEndsOn: "2026-11-30" })), "paycheck");
    expect(plan.zeroOffers).toEqual([]);
    expect(plan.flags).toEqual([]);
    expect(plan.periods[0].steps.find((s) => s.key === "debt_high-c1")?.detail).toContain("26.99%");
  });

  it("a pay-in-full card on a 0% offer pays the minimum, not the statement, until the payoff", () => {
    const plan = buildPlan(
      base(card({ promoEndsOn: "2027-09-30" }), { scheduled: [due({ amountCents: 120_000, laterAmountCents: null, minimumCents: 3_500, detail: "Statement balance" })] }),
      "paycheck",
    );
    expect(plan.periods[0].dues.find((d) => d.name === "Card")).toMatchObject({ amountCents: 3_500 });
  });

  it("money already set aside counts toward the payoff and not toward the emergency fund", () => {
    const plan = buildPlan(base(card({ promoEndsOn: "2027-09-30", setAsideCents: 40_000 })), "paycheck");
    expect(plan.zeroOffers[0]).toMatchObject({ setAsideCents: 40_000, monthlyToClearCents: Math.ceil(80_000 / 9), setAsideMonthlyCents: Math.ceil((80_000 - 3_500 * 9) / 9) });
    const without = buildPlan(base(card({ promoEndsOn: "2027-09-30" })), "paycheck");
    expect(plan.emergency.balanceCents).toBe(without.emergency.balanceCents - 40_000);
  });

  it("store financing keeps its own clear-by-deadline rule", () => {
    const plan = buildPlan(base(card({ deferredInterestCents: 30_000, promoEndsOn: "2027-06-05" })), "paycheck");
    expect(plan.zeroOffers).toEqual([]);
    expect(plan.periods[0].fixed.some((f) => f.key === "deadline-c1")).toBe(true);
  });
});
