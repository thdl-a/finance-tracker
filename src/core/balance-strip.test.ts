import { describe, expect, it } from "vitest";
import { balanceStrip } from "./balance-strip";

const TODAY = "2026-12-11";

describe("balanceStrip", () => {
  it("groups checking, savings (incl. HYSA) and cards, skipping empty groups", () => {
    const strip = balanceStrip(
      [
        { type: "checking", balanceCents: 250_000, asOf: TODAY, balanceFrom: "bank" },
        { type: "hysa", balanceCents: 1_000_000, asOf: "2026-12-10", balanceFrom: "entered" },
        { type: "savings", balanceCents: 50_000, asOf: "2026-12-09", balanceFrom: "entered" },
        { type: "401k", balanceCents: 9_999_999, asOf: TODAY, balanceFrom: "bank" },
      ],
      TODAY,
    );
    expect(strip.map((s) => [s.key, s.cents, s.freshness, s.stale])).toEqual([
      ["checking", 250_000, "From your bank today", false],
      ["savings", 1_050_000, "Updated Dec 9", false],
    ]);
  });

  it("is only as fresh as the oldest balance, and flags a stale or missing one", () => {
    const strip = balanceStrip(
      [
        { type: "credit_card", balanceCents: 40_000, asOf: TODAY, balanceFrom: "bank" },
        { type: "credit_card", balanceCents: 10_000, asOf: "2026-11-30", balanceFrom: "payment" },
        { type: "checking", balanceCents: 0, asOf: null, balanceFrom: null },
      ],
      TODAY,
    );
    expect(strip.find((s) => s.key === "cards")).toMatchObject({ cents: 50_000, freshness: "Updated Nov 30", stale: true });
    expect(strip.find((s) => s.key === "checking")).toMatchObject({ freshness: "Not entered yet", stale: true });
  });

  it("says yesterday, and the year for last year's dates", () => {
    expect(balanceStrip([{ type: "checking", balanceCents: 1, asOf: "2026-12-10", balanceFrom: "bank" }], TODAY)[0].freshness).toBe("From your bank yesterday");
    expect(balanceStrip([{ type: "checking", balanceCents: 1, asOf: "2025-12-20", balanceFrom: "entered" }], TODAY)[0].freshness).toMatch(/2025/);
  });
});
