import { describe, expect, it } from "vitest";
import { splitPaycheck, splitProblem, toSavingsCents, type DepositPlan } from "./deposits";

const plan = (splits: DepositPlan["splits"], mainToSavings = false): DepositPlan => ({ main: { name: "Checking", toSavings: mainToSavings }, splits });

describe("paycheck split", () => {
  it("gives each account its percentage or amount, in order, and the main account the rest", () => {
    const parts = splitPaycheck(200_000, plan([
      { name: "HYSA", toSavings: true, pct: 0.2 },
      { name: "Joint", toSavings: false, amountCents: 30_000 },
    ]));
    expect(parts.map((p) => [p.name, p.amountCents, p.main])).toEqual([
      ["Checking", 130_000, true],
      ["HYSA", 40_000, false],
      ["Joint", 30_000, false],
    ]);
  });
  it("a short paycheck shrinks the main account first, and never goes below $0", () => {
    const parts = splitPaycheck(25_000, plan([{ name: "HYSA", toSavings: true, amountCents: 20_000 }, { name: "Joint", toSavings: false, amountCents: 20_000 }]));
    expect(parts.map((p) => p.amountCents)).toEqual([0, 20_000, 5_000]);
  });
  it("counts what lands in savings, including the main account when it's savings", () => {
    expect(toSavingsCents(200_000, plan([{ name: "HYSA", toSavings: true, pct: 0.25 }]))).toBe(50_000);
    expect(toSavingsCents(200_000, plan([{ name: "Checking 2", toSavings: false, amountCents: 50_000 }], true))).toBe(150_000);
    expect(toSavingsCents(200_000, null)).toBe(0);
  });
});

describe("split problems", () => {
  const row = (accountId: number | null, amountCents: number | null, pct: number | null) => ({ accountId, amountCents, pct });
  const empty = row(null, null, null);
  it("accepts no split, and a split that leaves the main account something", () => {
    expect(splitProblem(200_000, null, [empty, empty])).toBeNull();
    expect(splitProblem(200_000, 1, [row(2, null, 0.2), row(3, 50_000, null)])).toBeNull();
  });
  it("names the field to fix", () => {
    expect(splitProblem(200_000, null, [row(2, null, 0.2), empty])?.field).toBe("depositAccountId");
    expect(splitProblem(200_000, 1, [row(null, 10_000, null), empty])?.field).toBe("deposit2Account");
    expect(splitProblem(200_000, 1, [row(1, 10_000, null), empty])?.message).toMatch(/already in this split/);
    expect(splitProblem(200_000, 1, [row(2, null, null), empty])?.field).toBe("deposit2Value");
    expect(splitProblem(200_000, 1, [row(2, null, 0), empty])?.message).toMatch(/more than 0/);
  });
  it("rejects a split that leaves nothing for the main account", () => {
    expect(splitProblem(200_000, 1, [row(2, null, 0.6), row(3, null, 0.4)])?.field).toBe("deposit3Value");
    expect(splitProblem(200_000, 1, [row(2, 200_000, null), empty])?.message).toMatch(/nothing is left for the main account/);
  });
});
