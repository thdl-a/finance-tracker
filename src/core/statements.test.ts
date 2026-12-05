import { describe, expect, it } from "vitest";
import { cardMinimumDue, nextStatementAfter, statementPayment } from "./statements";

describe("after a $0 statement", () => {
  it("the next payment is due after the next statement closes", () => {
    // $0 statement closed Nov 28 (due Dec 22, nothing owed); next closes Dec 28, due Jan 22
    expect(nextStatementAfter("2026-11-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-12-28", dueDate: "2027-01-22" });
    // an old $0 statement (Sep): a later statement (Nov 28, not entered) is the one due next, Dec 22
    expect(nextStatementAfter("2026-09-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-11-28", dueDate: "2026-12-22" });
  });
});

describe("minimum payment rules", () => {
  it("$25 plus 1% of the statement, or of the current balance with no statement", () => {
    expect(cardMinimumDue({ balanceCents: 40_000, apr: 0, statementBalanceCents: 40_000, minPaymentRule: "floor_plus_1pct" })).toBe(2_900);
    expect(cardMinimumDue({ balanceCents: 40_000, apr: 0, minPaymentCents: 2_500, minPaymentRule: "floor_plus_1pct" })).toBe(2_900);
    expect(cardMinimumDue({ balanceCents: 2_000, apr: 0, minPaymentRule: "floor_plus_1pct" })).toBe(2_000); // never more than owed
    // standard: 1% + interest, at least $25
    expect(cardMinimumDue({ balanceCents: 40_000, apr: 0, statementBalanceCents: 40_000 })).toBe(2_500);
    expect(statementPayment({ balanceCents: 40_000, statementBalanceCents: 40_000, statementDate: "2026-11-16", dueDay: 10, apr: 0, minPaymentRule: "floor_plus_1pct", today: "2026-12-05" })?.minimumCents).toBe(2_900);
  });
});
