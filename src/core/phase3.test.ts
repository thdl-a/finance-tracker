import { describe, expect, it } from "vitest";
import { cardAge, feeMonthOf, nextAnnualFee, openedLabel } from "./annual-fee";
import { buildAlerts } from "./alerts";
import { vestingStatus } from "./retirement";

const noAlerts = { cards: [], activations: [], promotions: [], recurring: [] };

describe("card yearly fee", () => {
  it("is charged in the month set, else the month opened", () => {
    expect(feeMonthOf({ feeMonth: 3, openedOn: "2023-05-09" })).toBe(3);
    expect(feeMonthOf({ openedOn: "2023-05-09" })).toBe(5);
    expect(feeMonthOf({})).toBeNull();
  });

  it("finds the next charge, this month included", () => {
    expect(nextAnnualFee({ feeCents: 9500, openedOn: "2023-05-09" }, "2026-12-05")).toEqual({ month: "2027-05", startsOn: "2027-05-01", amountCents: 9500, thisMonth: false });
    expect(nextAnnualFee({ feeCents: 9500, feeMonth: 12 }, "2026-12-05")?.thisMonth).toBe(true);
    expect(nextAnnualFee({ feeCents: 9500, feeMonth: 1 }, "2026-12-05")?.month).toBe("2027-01");
  });

  it("waits a year after a card opened this month, and skips cards with no fee or no month", () => {
    expect(nextAnnualFee({ feeCents: 9500, openedOn: "2026-12-01" }, "2026-12-05")?.month).toBe("2027-12");
    expect(nextAnnualFee({ feeCents: 0, feeMonth: 1 }, "2026-12-05")).toBeNull();
    expect(nextAnnualFee({ feeCents: 9500 }, "2026-12-05")).toBeNull();
  });

  it("describes card age", () => {
    expect(cardAge("2023-05-09", "2026-12-05")).toBe("3 years, 6 months");
    expect(cardAge("2026-11-05", "2026-12-05")).toBe("1 month");
    expect(cardAge("2026-12-01", "2026-12-05")).toBe("less than a month");
    expect(openedLabel("2025-12-05", "2026-12-05")).toBe("Opened December 2025 (1 year)");
  });

  it("warns 45 days ahead and in the month it's charged", () => {
    const card = (annualFee: object) => ({ id: 1, name: "Sapphire ••1111", balanceCents: 0, creditLimitCents: 500000, annualFee: { feeCents: 9500, ...annualFee } });
    const soon = buildAlerts({ ...noAlerts, today: "2026-12-05", cards: [card({ feeMonth: 1 })] });
    expect(soon).toHaveLength(1);
    expect(soon[0]).toMatchObject({ kind: "annual_fee", severity: "info", date: "2027-01-01" });
    expect(soon[0].message).toContain("$95.00 yearly fee is charged in January 2027");
    expect(buildAlerts({ ...noAlerts, today: "2026-12-05", cards: [card({ feeMonth: 12 })] })[0].severity).toBe("warning");
    expect(buildAlerts({ ...noAlerts, today: "2026-12-05", cards: [card({ feeMonth: 3 })] })).toHaveLength(0);
  });
});

describe("401(k) vesting", () => {
  it("cliff: nothing until the date, then everything", () => {
    const v = vestingStatus({ schedule: "cliff", years: 3, startDate: "2025-03-10", employerBalanceCents: 400000, today: "2026-12-05" });
    expect(v).toMatchObject({ vestedPct: 0, years: 1, next: { on: "2028-03-10", pct: 1 }, fullOn: "2028-03-10", vestedCents: 0, unvestedCents: 400000 });
    expect(vestingStatus({ schedule: "cliff", years: 3, startDate: "2023-03-10", today: "2026-12-05" })).toMatchObject({ vestedPct: 1, next: null, fullOn: null });
  });

  it("graded: an equal share each full year", () => {
    const v = vestingStatus({ schedule: "graded", years: 5, startDate: "2024-01-15", employerBalanceCents: 100000, today: "2026-12-05" });
    expect(v).toMatchObject({ years: 2, next: { on: "2027-01-15", pct: 0.6 }, fullOn: "2029-01-15", vestedCents: 40000, unvestedCents: 60000 });
    expect(v!.vestedPct).toBeCloseTo(0.4);
    // The anniversary itself counts.
    expect(vestingStatus({ schedule: "graded", years: 4, startDate: "2025-12-05", today: "2026-12-05" })!.vestedPct).toBe(0.25);
  });

  it("immediate is all yours; a schedule with no start date can't be worked out", () => {
    expect(vestingStatus({ schedule: "immediate", employerBalanceCents: 5000, today: "2026-12-05" })).toMatchObject({ vestedPct: 1, vestedCents: 5000, unvestedCents: 0 });
    expect(vestingStatus({ schedule: "cliff", years: 3, today: "2026-12-05" })).toBeNull();
  });

  it("alerts within 90 days of the next step", () => {
    const vesting = [{ accountName: "Vanguard 401(k)", nextOn: "2027-01-15", nextPct: 0.6, unvestedCents: 60000 }];
    const a = buildAlerts({ ...noAlerts, today: "2026-12-05", vesting });
    expect(a).toHaveLength(1);
    expect(a[0].message).toBe(
      "Vanguard 401(k): on Jan 15, 2027 you'll own 60% of your employer's money ($600.00 isn't yours yet). If you're thinking of changing jobs, leaving after that date keeps more.",
    );
    expect(buildAlerts({ ...noAlerts, today: "2026-09-01", vesting })).toHaveLength(0);
  });
});
