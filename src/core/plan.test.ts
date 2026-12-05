import { describe, expect, it } from "vitest";
import { buildPlan, DEFAULT_PLAN_SETTINGS, duesBetween, payEvents, type PlanInput } from "./plan";

const base = (over: Partial<PlanInput> = {}): PlanInput => ({
  today: "2026-12-05",
  settings: { ...DEFAULT_PLAN_SETTINGS },
  // $2,000 every 2 weeks → $4,333.33 a month
  income: [{ name: "Job", netPerPaycheckCents: 200_000, payFrequency: "biweekly", nextPayday: "2026-12-11" }],
  bills: [{ name: "Rent", amountCents: 150_000, frequency: "monthly" }],
  spending: { monthlyCents: 50_000, source: "history", detail: "avg" },
  debts: [],
  scheduled: [],
  checking: { balanceCents: 400_000, minBalanceCents: 25_000, count: 1 },
  savings: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
  goals: [],
  match: null,
  k401: null,
  roth: null,
  ...over,
});

const stepTotal = (p: ReturnType<typeof buildPlan>["periods"][number]) => p.steps.reduce((s, x) => s + x.amountCents, 0);

describe("pay events and dues", () => {
  it("merges paydays from several jobs by date", () => {
    const ev = payEvents(
      [
        { name: "A", netPerPaycheckCents: 100, payFrequency: "biweekly", nextPayday: "2026-12-11" },
        { name: "B", netPerPaycheckCents: 50, payFrequency: "monthly", nextPayday: "2026-11-25" },
      ],
      "2026-12-05",
      "2027-01-10",
    );
    expect(ev.map((e) => [e.date, e.amountCents])).toEqual([
      ["2026-12-11", 100],
      ["2026-12-24", 150], // Christmas payday arrives the day before
      ["2027-01-08", 100],
    ]);
  });
  it("lists dated payments inside a window, with the later amount after the first", () => {
    const dues = duesBetween([{ name: "Card", kind: "card", next: "2026-12-15", frequency: "monthly", amountCents: 900, laterAmountCents: null }], "2026-12-01", "2027-02-01");
    expect(dues).toEqual([
      { date: "2026-12-15", name: "Card", kind: "card", amountCents: 900, detail: undefined },
      { date: "2027-01-15", name: "Card", kind: "card", amountCents: null, detail: undefined },
    ]);
  });
});

describe("buildPlan", () => {
  it("every paycheck is fully assigned: fixed costs plus steps add up to take-home pay", () => {
    const plan = buildPlan(base(), "paycheck");
    expect(plan.periods).toHaveLength(6);
    for (const p of plan.periods) {
      expect(p.incomeCents).toBe(200_000);
      expect(p.fixedCents + stepTotal(p)).toBe(p.incomeCents);
    }
    expect(plan.periods[0].label).toBe("Paycheck on Dec 11, 2026");
    expect(plan.periods[0].end).toBe("2026-12-24"); // the next payday, moved off Christmas
  });

  it("cushion is 1.5 months of expenses, or the bank minimum when that is higher", () => {
    // expenses: rent 1,500 + spending 500 = 2,000/mo → cushion 3,000, emergency 6,000
    const plan = buildPlan(base(), "paycheck");
    expect(plan.monthlyExpensesCents).toBe(200_000);
    expect(plan.cushion.targetCents).toBe(300_000);
    expect(plan.emergency.targetCents).toBe(600_000);
    const tiny = buildPlan(base({ bills: [], spending: { monthlyCents: 10_000, source: "history", detail: "" } }), "paycheck");
    expect(tiny.cushion).toMatchObject({ targetCents: 25_000, fromMinimum: true });
  });

  it("moves checking above the cushion to savings before the first payday", () => {
    const plan = buildPlan(base({ scheduled: [{ name: "Rent", kind: "bill", next: "2026-12-08", frequency: "monthly", amountCents: 150_000 }] }), "paycheck");
    // 4,000 in checking − 1,500 rent due before payday − 3,000 cushion → short of cushion, nothing to move
    expect(plan.beforeNextPay).toMatchObject({ until: "2026-12-11", knownCents: 150_000, moveToSavingsCents: 0, shortCents: 0 });
    const rich = buildPlan(base({ checking: { balanceCents: 1_000_000, minBalanceCents: 25_000, count: 1 } }), "paycheck");
    expect(rich.beforeNextPay.moveToSavingsCents).toBe(700_000);
  });

  it("follows the priority order: match, cushion, emergency fund, costly debt, Roth, more 401(k), cheap debt, savings", () => {
    const plan = buildPlan(
      base({
        // expenses 2,125/mo (with minimums) → cushion 3,187.50 and emergency 6,375; each $50 short
        checking: { balanceCents: 313_750, minBalanceCents: 0, count: 1 },
        savings: { balanceCents: 632_500, minBalanceCents: 0, count: 1 },
        debts: [
          { id: "card", name: "Card", balanceCents: 30_000, apr: 0.25, minPaymentCents: 2_500 },
          { id: "loan", name: "Loan", balanceCents: 500_000, apr: 0.05, minPaymentCents: 10_000 },
        ],
        match: { accountName: "401k", currentPct: 0.02, targetPct: 0.04, monthlyCostCents: 10_000, missedAnnualCents: 120_000 },
        roth: { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 20_000 }], yearlyLimitCents: 750_000 },
        k401: { accountName: "401k", extraMonthlyRoomCents: 10_000 },
      }),
      "paycheck",
    );
    const first = plan.periods[0];
    expect(first.steps.map((s) => s.kind)).toEqual(["match", "cushion", "emergency", "debt_high", "roth", "k401", "debt_low"]);
    expect(first.fixedCents + stepTotal(first)).toBe(200_000);
    // the card's extra pays off what's left after its minimum share
    const card = first.steps.find((s) => s.kind === "debt_high")!;
    expect(card.label).toBe("Extra on Card");
    expect(card.amountCents).toBe(30_000 - Math.round((2_500 * 200_000) / 433_333));
    expect(first.steps.find((s) => s.kind === "match")!.payroll).toBe(true);
    // the paid-off card frees its minimum in the next paycheck
    const second = plan.periods[1];
    expect(second.steps.some((s) => s.key === "debt_high-card")).toBe(false);
    expect(plan.highRateDebts.map((d) => d.name)).toEqual(["Card"]);
    expect(plan.lowRateDebts.map((d) => d.name)).toEqual(["Loan"]);
  });

  it("debts under the expected return come after the Roth; raising the expected return moves debts after investing", () => {
    const debts = [{ id: "sl", name: "Student loan", balanceCents: 2_000_000, apr: 0.065, minPaymentCents: 20_000 }];
    const roth = { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 750_000 }], yearlyLimitCents: 750_000 };
    const at75 = buildPlan(base({ debts, roth }), "paycheck").periods[0];
    expect(at75.steps.map((s) => s.kind)).toEqual(["roth"]);
    const at5 = buildPlan(base({ debts, roth, settings: { ...DEFAULT_PLAN_SETTINGS, expectedReturn: 0.05 } }), "paycheck").periods[0];
    expect(at5.steps.map((s) => s.kind)).toEqual(["debt_high"]);
  });

  it("store financing becomes a fixed payment that clears it before the deadline", () => {
    const plan = buildPlan(
      base({
        debts: [{ id: "store", name: "Store card", balanceCents: 120_000, apr: 0, minPaymentCents: 2_500, promoEndsOn: "2027-06-05", afterPromoApr: 0.2999, deferredInterestCents: 30_000 }],
      }),
      "month",
    );
    const line = plan.periods[1].fixed.find((f) => f.key === "deadline-store")!;
    expect(line.label).toBe("Store card: clear by Jun 5, 2027");
    expect(line.amountCents).toBe(20_000); // 1,200 over 6 months
    expect(plan.periods[1].fixed.some((f) => f.key === "minimums")).toBe(false);
  });

  it("a special rate ending soon (normal rate above the expected return) jumps the queue", () => {
    const plan = buildPlan(
      base({
        checking: { balanceCents: 0, minBalanceCents: 0, count: 1 },
        debts: [{ id: "bt", name: "Transfer", balanceCents: 300_000, apr: 0, minPaymentCents: 3_000, promoEndsOn: "2027-03-05", afterPromoApr: 0.24 }],
      }),
      "paycheck",
    );
    expect(plan.periods[0].steps[0]).toMatchObject({ kind: "promo", label: "Extra on Transfer" });
  });

  it("month view groups paydays by month; the first month counts only paydays still to come", () => {
    const plan = buildPlan(base(), "month");
    expect(plan.periods.map((p) => p.label).slice(0, 3)).toEqual(["Rest of December 2026", "January 2027", "February 2027"]);
    expect(plan.periods[0].incomeCents).toBe(400_000); // Dec 11 and Dec 25
    expect(plan.periods[1].incomeCents).toBe(400_000); // Jan 8 and Jan 22
    // full months cover a full month of costs
    expect(plan.periods[1].fixed.find((f) => f.key === "bills")!.amountCents).toBe(150_000);
  });

  it("shows a shortfall instead of steps when costs exceed pay", () => {
    const plan = buildPlan(base({ bills: [{ name: "Rent", amountCents: 500_000, frequency: "monthly" }] }), "paycheck");
    expect(plan.periods[0].spareCents).toBeLessThan(0);
    expect(plan.periods[0].steps).toEqual([]);
  });

  it("skips the Roth with a reason when income is over the limit, and opens next year's room in January", () => {
    const blocked = buildPlan(base({ roth: { accountName: "Roth", rooms: [], yearlyLimitCents: 0, blockedReason: "Over the limit" } }), "paycheck");
    expect(blocked.periods.flatMap((p) => p.steps).some((s) => s.kind === "roth")).toBe(false);
    expect(blocked.notes).toContain("Over the limit");
    const open = buildPlan(
      base({ checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 }, roth: { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 0 }], yearlyLimitCents: 750_000 } }),
      "paycheck",
    );
    expect(open.periods[0].steps.some((s) => s.kind === "roth")).toBe(false);
    expect(open.periods[2].steps.find((s) => s.kind === "roth")?.label).toBe("Put in your Roth IRA (2027)");
  });

  it("with no pay entered, there are no periods and a note says what to add", () => {
    const plan = buildPlan(base({ income: [] }), "paycheck");
    expect(plan.periods).toEqual([]);
    expect(plan.notes[0]).toMatch(/take-home pay/);
  });
});

describe("savings goals", () => {
  it("come after the emergency fund, and an emergency-fund goal isn't counted twice", () => {
    const plan = buildPlan(
      base({
        checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
        goals: [
          { name: "Emergency fund", monthlyCents: 50_000 },
          { name: "Trip", monthlyCents: 10_000 },
        ],
      }),
      "paycheck",
    );
    const kinds = plan.periods[0].steps.map((s) => s.key);
    expect(kinds).toEqual(["goal-Trip", "extra"]);
    expect(plan.notes.join(" ")).toMatch(/isn't counted twice/);
  });
});
