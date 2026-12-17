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
    const cards = p.fixed.find((f) => f.key === "cards")!;
    expect(cards.items).toEqual([expect.objectContaining({ label: "Card", amountCents: 120_000 })]); // the payoff replaces the minimum
    expect(cards.items![0].detail).toMatch(/^due Dec 19 · Pay off the 0% balance/);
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
    expect(dec.steps.find((f) => f.key === "setaside-c1")!.label).toBe("Set aside for Card payoff");
    expect(dec.fixed.find((f) => f.key === "cards")!.items![0]).toMatchObject({ label: "Card", amountCents: 2_500 });
    expect(dec.fixed.find((f) => f.key === "cards")!.items![0].detail).toContain("you'd need $500.00 a month");
    expect(dec.dues.find((d) => d.name === "Card")).toMatchObject({ amountCents: 2_500 });
    expect(dec.dues.find((d) => d.name === "Card")!.detail).toContain("you'd need $500.00 a month");
    // no extra payments on it while the 0% lasts
    expect(dec.steps.some((s) => s.kind.startsWith("debt_") && s.key.endsWith("c1"))).toBe(false);

    const jan = plan.periods[1];
    const saved = dec.steps.find((f) => f.key === "setaside-c1")!.amountCents;
    const payoff = jan.fixed.find((f) => f.key === "cards")!.items![0];
    expect(payoff.amountCents).toBeGreaterThan(100_000 - 2_500 - saved - 300); // the rest after December's minimum and the set-aside
    expect(payoff.amountCents).toBeLessThanOrEqual(100_000 - saved);
    expect(payoff.detail).toContain("from your set-aside in savings");
    expect(jan.dues.find((d) => d.name === "Card")).toMatchObject({ date: "2027-01-15", fromSavingsCents: saved });
    // the payoff is a one-time payment you make, even on a card with autopay
    const auto = buildPlan(base(debt, { scheduled: [due({ next: "2026-12-15", amountCents: 2_500, laterAmountCents: 2_500, minimumCents: 2_500, autopay: true })] }), "month");
    expect(auto.periods[0].dues.find((d) => d.name === "Card")!.autopay).toBe(true);
    expect(auto.periods[1].dues.find((d) => d.name === "Card")!.autopay).toBe(false);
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

describe("what each paycheck covers", () => {
  const input = (over: Partial<PlanInput> = {}): PlanInput => ({
    today: "2026-12-05",
    settings: { ...DEFAULT_PLAN_SETTINGS },
    income: [{ name: "Job", netPerPaycheckCents: 200_000, payFrequency: "biweekly", nextPayday: "2026-12-11" }],
    bills: [
      { name: "Rent", amountCents: 150_000, frequency: "monthly", nextChargeOn: "2026-12-30" },
      { name: "Netflix", amountCents: 1_549, frequency: "monthly", nextChargeOn: "2026-12-12", onCard: "Visa", onCardPaidInFull: true },
      { name: "Spotify", amountCents: 1_199, frequency: "monthly", nextChargeOn: "2026-12-20", onCard: "Store", onCardPaidInFull: false },
    ],
    spending: { monthlyCents: 0, source: "none", detail: "none" },
    debts: [],
    scheduled: [
      { name: "Rent", kind: "bill", next: "2026-12-30", frequency: "monthly", amountCents: 150_000 },
      { name: "Visa", kind: "card", next: "2026-12-15", frequency: "monthly", amountCents: 40_000, laterAmountCents: null, detail: "Statement balance" },
    ],
    checking: { balanceCents: 400_000, minBalanceCents: 0, count: 1 },
    savings: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
    goals: [],
    match: null,
    k401: null,
    roth: null,
    ...over,
  });

  it("counts only bills due before the next paycheck: rent on the 30th lands on the Dec 24 paycheck", () => {
    const plan = buildPlan(input(), "paycheck");
    const [dec11, dec24] = plan.periods;
    expect(dec11.fixed.some((f) => f.key === "bills")).toBe(false);
    expect(dec24.fixed.find((f) => f.key === "bills")).toMatchObject({ amountCents: 150_000 });
    expect(dec24.fixed.find((f) => f.key === "bills")!.items![0].detail).toMatch(/^due Dec 30/);
  });

  it("doesn't count subscriptions on a card as bills: the card payment covers them", () => {
    const plan = buildPlan(input(), "paycheck");
    const all = plan.periods.flatMap((p) => p.fixed.flatMap((f) => (f.key === "bills" ? f.items!.map((i) => i.label) : [])));
    expect(all).not.toContain("Netflix");
    expect(all).not.toContain("Spotify");
    // the Visa statement is paid on its due date, once
    expect(plan.periods[0].fixed.find((f) => f.key === "cards")).toMatchObject({ amountCents: 40_000 });
    // later Visa statements: about the subscriptions on it
    const jan = plan.periods.find((p) => p.dues.some((d) => d.name === "Visa" && d.date === "2027-01-15"))!;
    expect(jan.fixed.find((f) => f.key === "cards")!.items![0]).toMatchObject({ label: "Visa", amountCents: 1_549 });
    // monthly bills: rent, plus Netflix on the paid-in-full card; Spotify only adds to a card balance
    expect(plan.expenseParts.billsCents).toBe(151_549);
  });

  it("shows how much a paycheck is short of what's due", () => {
    const plan = buildPlan(input({ income: [{ name: "Job", netPerPaycheckCents: 100_000, payFrequency: "biweekly", nextPayday: "2026-12-11" }] }), "paycheck");
    expect(plan.periods[1].spareCents).toBe(100_000 - 150_000);
  });
});

describe("items with no due date", () => {
  it("a 0% balance on a card with no due day still pays its minimum share until the payoff", () => {
    const plan = buildPlan(base(card({ dueDay: null, promoEndsOn: "2027-09-30" }), { scheduled: [] }), "paycheck");
    expect(plan.periods[0].fixed.find((f) => f.key === "minimums")!.items![0]).toMatchObject({ label: "Card" });
  });
  it("a subscription on a paid-in-full card with no due day gets this paycheck's share", () => {
    const plan = buildPlan(base(card({ balanceCents: 0 }), { scheduled: [], bills: [{ name: "Music", amountCents: 1_000, frequency: "monthly", onCard: "Card", onCardPaidInFull: true }] }), "paycheck");
    expect(plan.periods[0].fixed.find((f) => f.key === "bills")!.items![0].detail).toContain("on Card, which has no due day set");
  });

  it("a recurring extra payment is not also set aside, and every 'to clear' figure agrees", () => {
    // Today Dec 5, paycheck Dec 11, due the 11th: payments Dec 11 .. Jun 11 are 7.
    const debt = card({ balanceCents: 57_177, minPaymentCents: 2_500, dueDay: 11, promoEndsOn: "2027-07-11", recurringExtraCents: 5_669 });
    const sched = due({ next: "2026-12-11", amountCents: 8_169, laterAmountCents: 8_169, minimumCents: 2_500, extraCents: 5_669, laterExtraCents: 5_669 });
    const plan = buildPlan(base(debt, { scheduled: [sched] }), "paycheck");
    const month = Math.ceil(57_177 / 7);
    expect(plan.periods[0].steps.some((f) => f.key === "setaside-c1")).toBe(false);
    expect(plan.zeroOffers[0]).toMatchObject({ monthlyToClearCents: month, setAsideMonthlyCents: 0 });
    expect(plan.periods[0].dues.find((d) => d.name === "Card")?.detail).toContain(`you'd need $${(month / 100).toFixed(2)} a month`);
  });

  it("a recurring extra that falls short only sets aside the shortfall", () => {
    const debt = card({ balanceCents: 57_177, minPaymentCents: 2_500, dueDay: 11, promoEndsOn: "2027-07-11", recurringExtraCents: 3_000 });
    const sched = due({ next: "2026-12-11", amountCents: 5_500, laterAmountCents: 5_500, minimumCents: 2_500, extraCents: 3_000, laterExtraCents: 3_000 });
    const plan = buildPlan(base(debt, { scheduled: [sched] }), "paycheck");
    expect(plan.zeroOffers[0].setAsideMonthlyCents).toBe(Math.ceil((57_177 - 5_500 * 7) / 7));
  });
});

describe("priority order: set-asides, the Roth deadline and cheap debt", () => {
  const roth = (left: number) => ({ accountName: "Roth", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: left }], yearlyLimitCents: 750_000 });

  it("a 0% set-aside isn't a must-pay: a short paycheck isn't short because of it, and later ones catch up", () => {
    const debt = card({ balanceCents: 1_200_000, minPaymentCents: 3_500, promoEndsOn: "2027-12-31" });
    const withRent = (rent: number) =>
      buildPlan(
        base(debt, {
          bills: [{ name: "Rent", amountCents: rent, frequency: "monthly" }],
          checking: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
          savings: { balanceCents: 2_000_000, minBalanceCents: 0, count: 1 },
        }),
        "paycheck",
      );
    const plan = withRent(350_000);
    const [first, second] = plan.periods;
    expect(first.fixed.some((f) => f.key === "setaside-c1")).toBe(false);
    expect(first.spareCents).toBeGreaterThan(0);
    const step = first.steps.find((s) => s.key === "setaside-c1")!;
    expect(step.kind).toBe("setaside");
    expect(step.amountCents).toBe(first.spareCents); // all that's left, short of the schedule
    expect(step.detail).toContain("later paychecks make it up");
    const onSchedule = (d?: string) => Math.round(Number(/the \$([\d,.]+) on schedule/.exec(d ?? "")![1].replace(/,/g, "")) * 100);
    // Next paycheck asks for more than it would have if nothing had been skipped.
    const fullySaved = withRent(150_000).periods[1].steps.find((s) => s.key === "setaside-c1")!.amountCents;
    expect(onSchedule(second.steps.find((s) => s.key === "setaside-c1")!.detail)).toBeGreaterThan(fullySaved);
  });

  it("a Roth year running out, starter fund, costly debt, the rest of the fund, then 0% set-asides; debt under the savings rate gets no extra", () => {
    const debts: PlanDebt[] = [
      card({ balanceCents: 300_000, minPaymentCents: 3_000, promoEndsOn: "2027-12-31" }),
      { id: "hi", name: "High", balanceCents: 20_000, apr: 0.25, minPaymentCents: 2_500 },
      { id: "car", name: "Car loan", balanceCents: 500_000, apr: 0.03, minPaymentCents: 10_000 },
    ];
    // expenses 1,500 + 500 + minimums 155 = 2,155/mo; checking holds exactly the cushion, savings is empty
    const input = (over: Partial<PlanInput> = {}) =>
      base(debts[0], {
        income: [{ name: "Job", netPerPaycheckCents: 1_500_000, payFrequency: "biweekly", nextPayday: "2026-12-11" }],
        debts,
        scheduled: [due({ amountCents: 3_000, laterAmountCents: 3_000, minimumCents: 3_000 })],
        checking: { balanceCents: 215_500, minBalanceCents: 0, count: 1 },
        savings: { balanceCents: 0, minBalanceCents: 0, count: 1 },
        roth: roth(300_000), // behind an even spread (~$2,568 left by Dec 11) with the deadline 4 months out
        ...over,
      });
    const plan = buildPlan(input(), "paycheck");
    const first = plan.periods[0];
    expect(first.steps.map((s) => s.key)).toEqual(["roth-2026", "emergency-starter", "debt_high-hi", "emergency", "setaside-c1", "extra"]);
    expect(first.steps[1].amountCents).toBe(215_500);
    expect(first.steps.find((s) => s.key === "roth-2026")!.amountCents).toBe(300_000);
    expect(first.steps.find((s) => s.key === "emergency")!.amountCents).toBe(3 * 215_500 - 215_500);
    expect(plan.cheapDebts.map((d) => d.name)).toEqual(["Car loan"]);
    expect(plan.lowRateDebts).toEqual([]);
    expect(plan.highRateDebts.map((d) => d.name)).toEqual(["High"]); // the 0% card has its own rule

    // A Roth year on schedule, or with its deadline far off, isn't rushed ahead of the emergency fund.
    const onTrack = buildPlan(input({ roth: roth(200_000) }), "paycheck").periods[0];
    expect(onTrack.steps.map((s) => s.key).indexOf("roth-2026")).toBeGreaterThan(onTrack.steps.map((s) => s.key).indexOf("setaside-c1"));

    // Store financing still running is cleared by its deadline, not listed as a cheap debt.
    const store: PlanDebt = { id: "st", name: "Store", balanceCents: 120_000, apr: 0, minPaymentCents: 2_000, promoEndsOn: "2027-06-30", deferredInterestCents: 30_000 };
    const withStore = buildPlan(input({ debts: [...debts, store] }), "paycheck");
    expect(withStore.cheapDebts.map((d) => d.name)).toEqual(["Car loan"]);
    // With no yearly limit known, a Roth year isn't guessed to be behind.
    const noLimit = buildPlan(input({ roth: { ...roth(300_000), yearlyLimitCents: null } }), "paycheck").periods[0];
    expect(noLimit.steps.map((s) => s.key).indexOf("roth-2026")).toBeGreaterThan(noLimit.steps.map((s) => s.key).indexOf("emergency"));

    // With savings paying less than the loan, the loan gets extra after investing.
    const lowSavings = buildPlan(input({ settings: { ...DEFAULT_PLAN_SETTINGS, savingsRate: 0.02 } }), "paycheck");
    expect(lowSavings.periods[0].steps.some((s) => s.key === "debt_low-car")).toBe(true);
    expect(lowSavings.lowRateDebts.map((d) => d.name)).toEqual(["Car loan"]);
  });
});

describe("0% set-asides a normal month can't pay for", () => {
  it("says how much would still be owed, and is quiet when they're covered", () => {
    const big = card({ balanceCents: 3_000_000, minPaymentCents: 30_000, promoEndsOn: "2027-12-31" });
    const plan = buildPlan(base(big, { scheduled: [due({ amountCents: 30_000, minimumCents: 30_000, laterAmountCents: 30_000 })] }), "paycheck");
    const z = plan.zeroOffers[0];
    // A normal month: 2 paychecks ($4,000) less rent, spending and the minimum ($2,300) leaves $1,700.
    expect(z.fundedMonthlyCents).toBe(170_000);
    expect(z.setAsideMonthlyCents).toBeGreaterThan(170_000);
    expect(z.shortCents).toBe((z.setAsideMonthlyCents - 170_000) * z.monthsLeft);
    expect(plan.flags[0]).toMatch(/^Card 0%: your budget leaves about \$1,700\.00 a month to set aside/);

    const small = buildPlan(base(card({ promoEndsOn: "2027-12-31" })), "paycheck").zeroOffers[0];
    expect(small.shortCents).toBe(0);
  });
});
