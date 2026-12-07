import { describe, expect, it } from "vitest";
import { cardMinimumDue, extraPaymentFor, monthlyInterestCents, nextStatementAfter, paymentsUntil, resolvePayStrategy, splitPaymentCents, statementPayment, statementToEnter } from "./statements";

describe("after a $0 statement", () => {
  it("the next payment is due after the next statement closes", () => {
    // $0 statement closed Nov 28 (due Dec 22, nothing owed); next closes Dec 28, due Jan 22
    expect(nextStatementAfter("2026-11-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-12-28", dueDate: "2027-01-22" });
    // an old $0 statement (Sep): a later statement (Nov 28, not entered) is the one due next, Dec 22
    expect(nextStatementAfter("2026-09-28", 28, 22, "2026-12-05")).toEqual({ closeDate: "2026-11-28", dueDate: "2026-12-22" });
  });
});

describe("minimum payment", () => {
  it("1% of the statement plus interest and fees, or $25 if that's more, never more than the statement", () => {
    // 1% of $400 = $4 → $25
    expect(cardMinimumDue({ balanceCents: 40_000, apr: 0, statementBalanceCents: 40_000 })).toBe(2_500);
    // $4,000 at 24%: 1% ($40) + a month's interest ($80) + a $40 late fee
    expect(cardMinimumDue({ balanceCents: 400_000, apr: 0.24, statementBalanceCents: 400_000, statementFeesCents: 4_000, payStrategy: "minimum" })).toBe(16_000);
    // paid in full last month: no interest charged
    expect(cardMinimumDue({ balanceCents: 400_000, apr: 0.24, statementBalanceCents: 400_000, payStrategy: "statement_full" })).toBe(4_000);
    expect(cardMinimumDue({ balanceCents: 2_000, apr: 0.2, statementBalanceCents: 2_000 })).toBe(2_000);
  });

  it("charges no interest on a balance under a 0% rate, and the regular rate on the rest", () => {
    const today = "2026-12-05";
    const whole = [{ kind: "intro_apr", endsOn: "2028-03-02", promoApr: 0 }];
    // Chase Slate: $12,511.16 at 0% → 1% = $125.11
    expect(cardMinimumDue({ balanceCents: 1_251_116, apr: 0.2549, statementBalanceCents: 1_251_116, payStrategy: "minimum", promotions: whole, today })).toBe(12_511);
    // once the offer has ended, interest counts again
    expect(cardMinimumDue({ balanceCents: 1_251_116, apr: 0.2549, statementBalanceCents: 1_251_116, payStrategy: "minimum", promotions: whole, today: "2028-03-03" })).toBe(12_511 + 26_576);
    // $1,000 card, $600 of it at 0%: interest only on $400 at 24% ($8) + 1% ($10) → $25
    expect(monthlyInterestCents(100_000, 0.24, [{ kind: "balance_transfer", balanceCents: 60_000, promoApr: 0, endsOn: "2027-06-01" }], today)).toBe(800);
    expect(
      statementPayment({ balanceCents: 1_251_116, statementBalanceCents: 1_251_116, statementDate: "2026-12-02", dueDay: 27, apr: 0.2549, payStrategy: "minimum", promotions: whole, today })?.minimumCents,
    ).toBe(12_511);
  });

  it("Automatic pays the minimum while a 0% rate runs, else the full statement", () => {
    const today = "2026-12-05";
    expect(resolvePayStrategy("auto", 0.25, [{ kind: "intro_apr", endsOn: "2027-01-01", promoApr: 0 }], today)).toBe("minimum");
    expect(resolvePayStrategy(null, 0.25, [{ kind: "intro_apr", endsOn: "2026-12-01", promoApr: 0 }], today)).toBe("statement_full"); // ended
    expect(resolvePayStrategy("auto", 0, [], today)).toBe("minimum");
    // Only part of the card at 0%: the regular part in full + the 0% part's share.
    expect(resolvePayStrategy("auto", 0.25, [{ kind: "deferred_interest", endsOn: "2027-06-01", balanceCents: 50_000, promoApr: 0 }], today)).toBe("split");
    expect(resolvePayStrategy("auto", 0.25, [{ kind: "intro_apr", endsOn: "2027-06-01", balanceCents: 0, promoApr: 0 }], today)).toBe("statement_full"); // nothing left on it
    expect(resolvePayStrategy("minimum", 0.25, [], today)).toBe("minimum");
    expect(resolvePayStrategy("statement_full", 0, [], today)).toBe("statement_full");
  });

  it("split: the regular part of the bill in full, plus each 0% part spread over the payments left", () => {
    const today = "2026-12-05";
    const promos = [{ kind: "deferred_interest", endsOn: "2027-05-10", balanceCents: 20_000, promoApr: 0 }];
    // Due Dec 10 … May 10: 6 payments → $33.34 a month toward the $200; the other $4,800 in full.
    expect(paymentsUntil("2026-12-10", "2027-05-10", 10)).toBe(6);
    expect(splitPaymentCents({ promotions: promos, dueDay: 10 }, 500_000, "2026-12-10", today)).toEqual({ totalCents: 483_334, regularCents: 480_000, installmentsCents: 3_334 });
    const sp = statementPayment({
      balanceCents: 500_000,
      statementBalanceCents: 500_000,
      statementDate: "2026-11-15",
      dueDay: 10,
      apr: 0.25,
      payStrategy: "split",
      promotions: promos,
      today,
    });
    expect(sp).toMatchObject({ strategy: "split", plannedCents: 483_334, amountCents: 500_000, payInFull: false });
    // Paying the regular part in full: no interest in the minimum.
    expect(sp?.minimumCents).toBe(5_000);
  });

  it("an extra payment applies every month, or only up to the due date it was set for", () => {
    expect(extraPaymentFor({ extraPaymentCents: 5_000 }, "2027-05-01")).toBe(5_000);
    expect(extraPaymentFor({ extraPaymentCents: 5_000, extraPaymentUntil: "2026-12-27" }, "2026-12-27")).toBe(5_000);
    expect(extraPaymentFor({ extraPaymentCents: 5_000, extraPaymentUntil: "2026-12-27" }, "2027-01-27")).toBe(0);
    expect(extraPaymentFor({ extraPaymentCents: null }, "2026-12-27")).toBe(0);
  });
});

describe("statementToEnter", () => {
  const card = (statementDate: string | null, statementDay: number | null = 14) => ({ statementDay, statementDate });

  it("asks from the day after a statement closes until it's entered", () => {
    expect(statementToEnter(card("2026-11-14"), "2026-12-14")).toBeNull();
    expect(statementToEnter(card("2026-11-14"), "2026-12-15")).toBe("2026-12-14");
    expect(statementToEnter(card("2026-12-14"), "2026-12-15")).toBeNull();
    expect(statementToEnter(card(null), "2026-12-15")).toBe("2026-12-14");
  });

  it("uses the month's last day for a short month, and needs a statement day", () => {
    expect(statementToEnter(card("2027-01-31", 31), "2027-03-01")).toBe("2027-02-28");
    expect(statementToEnter(card(null, null), "2026-12-15")).toBeNull();
  });
});
