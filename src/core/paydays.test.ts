import { describe, expect, it } from "vitest";
import { federalHolidays, payPeriodFor, shiftPayday, startShare, weekdaysBetween } from "./paydays";
import { buildPlan, DEFAULT_PLAN_SETTINGS, payEvents, type PlanIncome } from "./plan";

describe("federal holidays", () => {
  it("knows fixed and floating holidays, observed on the nearest weekday", () => {
    const h = federalHolidays(2026);
    for (const d of ["2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25"]) {
      expect(h.has(d), d).toBe(true);
    }
    expect(h.has("2026-07-04")).toBe(false); // Saturday: observed Friday the 3rd
    expect(h.size).toBe(11);
    // Jan 1, 2028 is a Saturday: observed Friday Dec 31, 2027; Christmas 2027 (Sat) on Friday the 24th.
    expect(federalHolidays(2027).has("2027-12-31")).toBe(true);
    expect(federalHolidays(2027).has("2027-12-24")).toBe(true);
    expect(federalHolidays(2028).has("2027-12-31")).toBe(false);
  });
});

describe("moving a payday", () => {
  it("moves weekend and holiday paydays to the business day before (or after, or not at all)", () => {
    expect(shiftPayday("2026-12-25")).toBe("2026-12-24"); // Christmas, Friday
    expect(shiftPayday("2026-12-25", "after")).toBe("2026-12-28");
    expect(shiftPayday("2026-12-25", "none")).toBe("2026-12-25");
    expect(shiftPayday("2026-08-15")).toBe("2026-08-14"); // Saturday
    expect(shiftPayday("2026-11-11")).toBe("2026-11-10"); // Veterans Day, Wednesday
    expect(shiftPayday("2026-12-11")).toBe("2026-12-11");
  });
});

describe("first paycheck after starting mid-period", () => {
  it("covers only the weekdays worked", () => {
    // Paid Dec 11 for the 2 weeks ending Sat Dec 5; started Mon Nov 30.
    const period = payPeriodFor("2026-12-11", "biweekly", 6);
    expect(period).toEqual({ start: "2026-11-22", end: "2026-12-05" });
    expect(startShare(period, "2026-11-30")).toEqual({ share: 0.5, worked: 5, total: 10 });
    // "1 week behind" (7 days) gives the same answer.
    expect(startShare(payPeriodFor("2026-12-11", "biweekly", 7), "2026-11-30").share).toBe(0.5);
    expect(startShare(period, "2026-11-01").share).toBe(1);
    expect(startShare(period, "2026-12-07").share).toBe(0);
    expect(startShare(period, null).share).toBe(1);
  });
  it("handles twice-a-month and monthly periods", () => {
    expect(payPeriodFor("2026-12-15", "semimonthly")).toEqual({ start: "2026-12-01", end: "2026-12-15" });
    expect(payPeriodFor("2026-12-31", "semimonthly")).toEqual({ start: "2026-12-16", end: "2026-12-31" });
    expect(payPeriodFor("2026-12-31", "monthly")).toEqual({ start: "2026-12-01", end: "2026-12-31" });
    expect(weekdaysBetween("2026-11-30", "2026-12-04")).toBe(5);
  });
});

const job: PlanIncome = { name: "Job", netPerPaycheckCents: 200_000, payFrequency: "biweekly", nextPayday: "2026-12-11", startDate: "2026-11-30", payLagDays: 6 };

describe("paychecks in the plan", () => {
  it("half first paycheck, Christmas payday a day early, then the regular schedule", () => {
    const ev = payEvents([job], "2026-12-05", "2027-01-23");
    expect(ev.map((e) => [e.date, e.amountCents])).toEqual([
      ["2026-12-11", 100_000],
      ["2026-12-24", 200_000],
      ["2027-01-08", 200_000],
      ["2027-01-22", 200_000],
    ]);
    expect(ev[0].parts[0].note).toMatch(/^first paycheck: 5 of 10 workdays, about \$1,000\.00; the pay you're behind/);
    expect(ev[1].parts[0].note).toBe("moved from Dec 25 (holiday)");
    // Moved to the 24th, so it still counts when today is the 24th.
    expect(payEvents([job], "2026-12-24", "2026-12-26").map((e) => e.date)).toEqual(["2026-12-24"]);
  });
  it("a one-time amount replaces the usual one for that payday", () => {
    const ev = payEvents([{ ...job, adjustments: [{ payDate: "2027-01-08", netCents: 50_000, note: "unpaid week off" }] }], "2026-12-05", "2027-01-10");
    expect(ev[2]).toMatchObject({ date: "2027-01-08", amountCents: 50_000, regularCents: 200_000 });
    expect(ev[2].parts[0].note).toBe("unpaid week off");
  });
  it("a short paycheck still owes its usual share of costs, so the plan shows it as short", () => {
    const plan = buildPlan(
      {
        today: "2026-12-05",
        settings: { ...DEFAULT_PLAN_SETTINGS },
        income: [job],
        bills: [{ name: "Rent", amountCents: 200_000, frequency: "monthly" }], // costs ≈ $1,154 a paycheck
        spending: { monthlyCents: 50_000, source: "history", detail: "" },
        debts: [],
        scheduled: [],
        checking: { balanceCents: 500_000, minBalanceCents: 0, count: 1 },
        savings: { balanceCents: 1_000_000, minBalanceCents: 0, count: 1 },
        goals: [],
        match: null,
        k401: null,
        roth: null,
      },
      "paycheck",
    );
    const [first, second] = plan.periods;
    expect(first.incomeCents).toBe(100_000);
    expect(first.fixedCents).toBe(second.fixedCents); // same costs as a full paycheck
    expect(first.spareCents).toBeLessThan(0);
    expect(second.label).toBe("Paycheck on Dec 24, 2026");
  });
});
