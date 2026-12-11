import { describe, expect, it } from "vitest";
import { buildPlan, DEFAULT_PLAN_SETTINGS, duesBetween, payEvents, rothOutlook, type PlanInput } from "./plan";
import { daysBetween } from "./dates";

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

  it("cushion is 1 month of expenses, or the bank minimum when that is higher", () => {
    // expenses: rent 1,500 + spending 500 = 2,000/mo → cushion 2,000, emergency 6,000
    const plan = buildPlan(base(), "paycheck");
    expect(plan.monthlyExpensesCents).toBe(200_000);
    expect(plan.cushion.targetCents).toBe(200_000);
    expect(plan.emergency.targetCents).toBe(600_000);
    const tiny = buildPlan(base({ bills: [], spending: { monthlyCents: 10_000, source: "history", detail: "" } }), "paycheck");
    expect(tiny.cushion).toMatchObject({ targetCents: 25_000, fromMinimum: true });
  });

  it("moves checking above the cushion to savings before the first payday", () => {
    const plan = buildPlan(base({ scheduled: [{ name: "Rent", kind: "bill", next: "2026-12-08", frequency: "monthly", amountCents: 150_000 }] }), "paycheck");
    // 4,000 in checking − 1,500 rent due before payday − 2,000 cushion → 500 to move
    expect(plan.beforeNextPay).toMatchObject({ until: "2026-12-11", knownCents: 150_000, moveToSavingsCents: 50_000, shortCents: 0 });
    const rich = buildPlan(base({ checking: { balanceCents: 1_000_000, minBalanceCents: 25_000, count: 1 } }), "paycheck");
    expect(rich.beforeNextPay.moveToSavingsCents).toBe(800_000);
  });

  it("follows the priority order: match, cushion, costly debt, rest of the emergency fund, Roth, more 401(k), cheaper debt", () => {
    const plan = buildPlan(
      base({
        // expenses 2,125/mo (with minimums) → cushion 2,125 and emergency 6,375; each $50 short
        checking: { balanceCents: 207_500, minBalanceCents: 0, count: 1 },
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
    expect(first.steps.map((s) => s.kind)).toEqual(["match", "cushion", "debt_high", "emergency", "roth", "k401", "debt_low"]);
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
    // on schedule (not a catch-up), so the Roth takes its even share
    const roth = { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 200_000 }], yearlyLimitCents: 750_000 };
    const at75 = buildPlan(base({ debts, roth }), "paycheck").periods[0];
    expect(at75.steps.map((s) => s.kind)).toEqual(["roth", "debt_low"]);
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
    expect(line.amountCents).toBe(17_500); // 1,200 over 6 months, less the $25 minimum
    // no due day set: the minimum is this month's share under loan payments
    expect(plan.periods[1].fixed.find((f) => f.key === "minimums")!.items).toEqual([expect.objectContaining({ label: "Store card", amountCents: 2_500 })]);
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

  it("skips the Roth with a reason when income is over the limit, and spreads next year's room from Apr 16", () => {
    const blocked = buildPlan(base({ roth: { accountName: "Roth", rooms: [], yearlyLimitCents: 0, blockedReason: "Over the limit" } }), "paycheck");
    expect(blocked.periods.flatMap((p) => p.steps).some((s) => s.kind === "roth")).toBe(false);
    expect(blocked.notes).toContain("Over the limit");
    const open = buildPlan(
      base({ checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 }, roth: { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 0 }], yearlyLimitCents: 750_000 } }),
      "month",
      7,
    );
    // Dec–Apr: 2026 is full and 2027's spread starts Apr 16, 2027.
    expect(open.periods.slice(0, 5).flatMap((p) => p.steps).some((s) => s.kind === "roth")).toBe(false);
    const may = open.periods[5].steps.find((s) => s.kind === "roth")!;
    expect(may.label).toBe("Put in your Roth IRA (2027)");
    expect(may.amountCents).toBe(Math.ceil((750_000 * 31) / 350)); // May's 31 days of the 350 left to Apr 15, 2028
    expect(open.periods[6].steps.find((s) => s.kind === "roth")!.amountCents).toBeLessThan(70_000);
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

describe("Roth outlook", () => {
  const roth = { accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 750_000 }], yearlyLimitCents: 750_000 };
  it("says when the plan fills the closing year, or how short it ends up by the deadline", () => {
    const onTrack = rothOutlook(base({ roth }))!;
    expect(onTrack).toMatchObject({ taxYear: 2026, deadline: "2027-04-15", limitCents: 750_000, contributedCents: 0, plannedCents: 750_000, shortCents: 0 });
    expect(onTrack.fullBy! <= "2027-04-15").toBe(true);

    const tight = rothOutlook(base({ roth, bills: [{ name: "Rent", amountCents: 330_000, frequency: "monthly" }] }))!;
    expect(tight.fullBy).toBeNull();
    expect(tight.shortCents).toBeGreaterThan(0);
    expect(tight.plannedCents + tight.shortCents).toBe(750_000);

    expect(rothOutlook(base({ roth: { ...roth, rooms: [{ ...roth.rooms[0], roomLeftCents: 0 }] } }))).toBeNull();
  });
});

describe("retirement share and HSA", () => {
  it("the 401(k) step says it stops at the retirement share; the HSA fills this year's room by Dec 31, then next year's limit", () => {
    const plan = buildPlan(
      base({
        checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
        k401: { accountName: "401k", extraMonthlyRoomCents: 62_500, cappedAtPct: 0.2 },
        hsa: { accountName: "HSA", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 40_000 }], yearlyLimits: { 2026: 440_000, 2027: 450_000 } },
      }),
      "paycheck",
    );
    const [dec11, dec24, jan8] = plan.periods;
    expect(dec11.steps.map((s) => s.kind)).toEqual(["k401", "hsa", "extra"]);
    expect(dec11.steps.find((s) => s.kind === "k401")!.detail).toContain("Brings your 401(k), with a full Roth IRA, to 20% of your pre-tax pay");
    // Dec 11 – Dec 24 is 13 of the 21 days left in 2026; the Dec 24 paycheck runs past Jan 1, so it takes the rest
    const first = dec11.steps.find((s) => s.kind === "hsa")!;
    expect(first.amountCents).toBe(Math.ceil((40_000 * 13) / 21));
    expect(dec24.steps.find((s) => s.kind === "hsa")!.amountCents).toBe(40_000 - first.amountCents);
    const jan = jan8.steps.find((s) => s.kind === "hsa")!;
    expect(jan.label).toBe("Put in your HSA (2027)");
    expect(jan.amountCents).toBe(Math.ceil((450_000 * 14) / 358)); // next year's own limit, over Jan 8 – Dec 31
    expect(jan.payroll).toBe(true);

    // Early in the year, last year's room left over is still open until Apr 15: deposit it yourself for that tax year.
    const early = buildPlan(
      base({
        today: "2027-01-05",
        checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
        hsa: { accountName: "HSA", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 30_000 }, { taxYear: 2027, deadline: "2028-04-15", roomLeftCents: 450_000 }], yearlyLimits: { 2026: 440_000, 2027: 450_000 } },
      }),
      "paycheck",
    ).periods[0];
    const prior = early.steps.find((s) => s.key === "hsa-2026")!;
    expect(prior.payroll).toBe(false);
    expect(prior.detail).toContain("choose tax year 2026");
    expect(prior.amountCents).toBe(Math.ceil((30_000 * daysBetween(early.start, early.end)) / daysBetween(early.start, "2027-04-16")));
    expect(early.steps.some((s) => s.key === "hsa-2027")).toBe(true);

    const none = buildPlan(base({ checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 }, hsa: null }), "paycheck");
    expect(none.periods.flatMap((p) => p.steps).some((s) => s.kind === "hsa")).toBe(false);
  });
});

describe("split paycheck", () => {
  // No cushion or emergency fund yet: checking and savings at $0.
  const empty = { checking: { balanceCents: 0, minBalanceCents: 0, count: 1 }, savings: { balanceCents: 0, minBalanceCents: 0, count: 1 } };
  const job = (deposit: NonNullable<PlanInput["income"][number]["deposit"]>) => [{ name: "Job", netPerPaycheckCents: 200_000, payFrequency: "biweekly" as const, nextPayday: "2026-12-11", deposit }];
  const toHysa = (pct: number) => ({ main: { name: "Checking", toSavings: false }, splits: [{ name: "Ally HYSA", toSavings: true, pct }] });

  it("the part deposited into savings pays the savings steps; the rest of the list uses checking", () => {
    const without = buildPlan(base(empty), "paycheck").periods[0];
    expect(without.steps.map((x) => x.kind)).toEqual(["cushion"]); // the cushion takes all of it
    const p = buildPlan(base({ ...empty, income: job(toHysa(0.25)) }), "paycheck").periods[0];
    expect(p.toSavingsCents).toBe(50_000);
    expect(p.savingsTo).toEqual(["Ally HYSA"]);
    expect(p.moveFromSavingsCents).toBe(0);
    const cushion = p.steps.find((x) => x.kind === "cushion")!;
    const starter = p.steps.find((x) => x.key === "emergency-starter")!;
    expect(cushion.amountCents).toBe(200_000 - 50_000 - p.fixedCents);
    expect(cushion.fromSplitCents).toBeUndefined();
    expect(starter.amountCents).toBe(50_000);
    expect(starter.fromSplitCents).toBe(50_000);
    expect(starter.detail).toMatch(/It already goes to Ally HYSA from your paycheck\./);
    expect(p.fixedCents + stepTotal(p)).toBe(p.incomeCents);
  });

  it("when what lands in checking doesn't cover Must pay, says to move the difference from savings", () => {
    const p = buildPlan(base({ ...empty, income: job(toHysa(0.6)) }), "paycheck").periods[0];
    expect(p.moveFromSavingsCents).toBe(p.fixedCents - 80_000);
    expect(p.steps.find((x) => x.kind === "cushion")).toBeUndefined(); // nothing left in checking
    expect(p.steps[0].fromSplitCents).toBe(120_000 - p.moveFromSavingsCents);
    expect(p.fixedCents + stepTotal(p)).toBe(p.incomeCents);
  });

  it("money left in savings after the savings steps is extra savings, not moved back to checking", () => {
    const p = buildPlan(base({ income: job(toHysa(0.25)) }), "paycheck").periods[0]; // emergency fund already full
    const extra = p.steps.find((x) => x.kind === "extra")!;
    expect(extra.fromSplitCents).toBe(50_000);
    expect(p.fixedCents + stepTotal(p)).toBe(p.incomeCents);
  });

  it("a main account in savings with a fixed amount to checking counts the rest as savings", () => {
    const p = buildPlan(base({ ...empty, income: job({ main: { name: "Ally HYSA", toSavings: true }, splits: [{ name: "Checking", toSavings: false, amountCents: 150_000 }] }) }), "paycheck").periods[0];
    expect(p.toSavingsCents).toBe(50_000);
    expect(p.savingsTo).toEqual(["Ally HYSA"]);
  });
});


describe("take-home in a normal month", () => {
  it("counts 2 biweekly paychecks, and lists the months with a third one in the next year", () => {
    const plan = buildPlan(base(), "paycheck"); // $2,000 every 2 weeks from Dec 11, 2026
    expect(plan.monthlyIncomeCents).toBe(433_333); // 26 ÷ 12 paychecks: the yearly average
    expect(plan.typicalMonthIncomeCents).toBe(400_000);
    expect(plan.extraPaydayMonths).toEqual([
      { month: "2027-04", extraCents: 200_000 }, // Apr 2, 16, 30
      { month: "2027-10", extraCents: 200_000 }, // Oct 1, 15, 29
    ]);
  });
  it("twice-a-month pay has no extra months", () => {
    const plan = buildPlan(base({ income: [{ name: "Job", netPerPaycheckCents: 200_000, payFrequency: "semimonthly", nextPayday: "2026-12-15" }] }), "month");
    expect(plan.typicalMonthIncomeCents).toBe(plan.monthlyIncomeCents);
    expect(plan.extraPaydayMonths).toEqual([]);
  });
});
