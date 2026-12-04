import { describe, expect, it } from "vitest";
import { annualFromPct, plan401k, planRoth, resolveLimit } from "./retirement";

const rows = [
  { year: 2026, kind: "401k_employee", amountCents: 2_450_000 },
  { year: 2026, kind: "ira", amountCents: 750_000 },
];
const fmt = (c: number) => `$${(c / 100).toFixed(0)}`;

describe("resolveLimit", () => {
  it("returns exact year with no note", () => {
    expect(resolveLimit(rows, "ira", 2026)).toEqual({ amountCents: 750_000, year: 2026, note: null });
  });
  it("falls back to the latest known year with a note", () => {
    const r = resolveLimit(rows, "ira", 2027);
    expect(r.amountCents).toBe(750_000);
    expect(r.year).toBe(2026);
    expect(r.note).toMatch(/2027 limits not entered yet/);
  });
  it("handles a kind with no rows", () => {
    expect(resolveLimit(rows, "401k_catchup", 2026).amountCents).toBeNull();
  });
});

describe("plan401k", () => {
  const base = { grossAnnualCents: 10_000_000, traditionalPct: 0.02, rothPct: 0, matchRate: 1, matchUpToPct: 0.04, limitCents: 2_450_000, fmt };
  it("computes match gap and message", () => {
    const p = plan401k(base);
    expect(p.employeeAnnualCents).toBe(200_000);
    expect(p.employerMatchCents).toBe(200_000);
    expect(p.missedMatchCents).toBe(200_000);
    expect(p.message).toContain("$2000/yr");
    expect(p.message).toContain("4%");
  });
  it("no message when full match captured; room left under limit", () => {
    const p = plan401k({ ...base, traditionalPct: 0.05, rothPct: 0.05 });
    expect(p.fullMatch).toBe(true);
    expect(p.message).toBeNull();
    expect(p.roomLeftCents).toBe(2_450_000 - 1_000_000);
  });
  it("flags over-limit and handles missing limit/match", () => {
    expect(plan401k({ ...base, traditionalPct: 0.3 }).overLimit).toBe(true);
    const p = plan401k({ ...base, matchRate: null, matchUpToPct: null, limitCents: null });
    expect(p.message).toBeNull();
    expect(p.roomLeftCents).toBeNull();
  });
  it("annualFromPct rounds", () => {
    expect(annualFromPct(9_999_999, 0.1)).toBe(1_000_000);
  });
});

describe("planRoth", () => {
  const base = { balanceCents: 1_000_000, contributedThisYearCents: 300_000, limitCents: 750_000, goalCents: null, goalDate: null, expectedReturn: 0.07, now: "2026-12-04" };
  it("computes room left without a goal", () => {
    const p = planRoth(base);
    expect(p.roomLeftCents).toBe(450_000);
    expect(p.goal).toBeNull();
  });
  it("checks goal feasibility", () => {
    const ok = planRoth({ ...base, goalCents: 2_000_000, goalDate: "2036-12-04" });
    expect(ok.goal?.monthsToGoal).toBe(120);
    expect(ok.goal?.feasible).toBe(true);
    const bad = planRoth({ ...base, goalCents: 50_000_000, goalDate: "2030-12-04" });
    expect(bad.goal?.feasible).toBe(false);
  });
});
