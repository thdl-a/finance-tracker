import { describe, expect, it } from "vitest";
import { cardFactsFrom, cardFlags, dueSortKey, nextPayment, specialRateLines, utilizationOf, type CardFacts } from "./card-panel";

const TODAY = "2026-12-05";
const base: CardFacts = { balanceCents: 124_000, creditLimitCents: 500_000, apr: 0.2499, dueDay: 18, annualFeeCents: 0, promotions: [] };

describe("card panel", () => {
  it("next payment: the statement when there is one, else an estimate from the due day", () => {
    const stmt = { ...base, statementBalanceCents: 100_000, statementDate: "2026-11-20", payStrategy: "statement_full" as const };
    expect(nextPayment(stmt, TODAY)).toEqual({ amountCents: 100_000, dueDate: "2026-12-18", detail: "statement balance, avoids interest" });
    const min = nextPayment({ ...stmt, payStrategy: "minimum" }, TODAY);
    expect(min).toMatchObject({ dueDate: "2026-12-18", detail: "minimum · $1,000.00 avoids interest" });
    expect(nextPayment(base, TODAY)).toMatchObject({ dueDate: "2026-12-18", detail: "estimated minimum" });
    expect(nextPayment({ ...base, payStrategy: "statement_full" }, TODAY)).toEqual({ amountCents: null, dueDate: "2026-12-18", detail: "your statement balance" });
    expect(nextPayment({ ...base, balanceCents: 0 }, TODAY)).toEqual({ nothingDue: "Nothing owed" });
    expect(nextPayment({ ...base, dueDay: null }, TODAY)).toBeNull();
    expect(nextPayment({ ...base, statementBalanceCents: 0, statementDate: "2026-11-20", statementDay: 20 }, TODAY)).toEqual({
      nothingDue: "Nothing due this cycle; next statement closes Dec 20",
    });
  });

  it("labels: missing due day and due soon first, then autopay and how you pay", () => {
    expect(cardFlags({ ...base, dueDay: null }, TODAY)[0]).toEqual({ text: "No due day — add it", tone: "bad", fixField: "dueDay" });
    expect(cardFlags({ ...base, dueDay: 7 }, TODAY)[0]).toEqual({ text: "Due in 2 days", tone: "bad" });
    expect(cardFlags({ ...base, dueDay: 10 }, TODAY)[0]).toEqual({ text: "Due in 5 days", tone: "warn" });
    // Autopay: no "due soon" nag.
    expect(cardFlags({ ...base, dueDay: 7, autopay: true, payStrategy: "statement_full" }, TODAY).map((f) => f.text)).toEqual(["Autopay on", "Pays in full"]);
    expect(cardFlags({ ...base, minPaymentRule: "floor_plus_1pct", payStrategy: "minimum" }, TODAY).map((f) => f.text)).toEqual(["Pays the minimum", "Minimum: $25 + 1%"]);
  });

  it("labels special rates ending within 60 days and a yearly fee within 45", () => {
    const flags = cardFlags(
      { ...base, annualFeeCents: 9_500, annualFeeMonth: 1, promotions: [{ kind: "intro_apr", endsOn: "2027-01-10", promoApr: 0 }, { kind: "intro_apr", endsOn: "2027-06-01" }] },
      TODAY,
    ).map((f) => f.text);
    expect(flags).toEqual(["0% rate ends in 36 days", "$95.00 fee in January"]);
  });

  it("special rate lines, utilization and sort order", () => {
    expect(specialRateLines({ ...base, promotions: [{ kind: "balance_transfer", endsOn: "2027-03-15", promoApr: 0, balanceCents: 80_000 }, { kind: "signup_bonus", endsOn: "2027-01-01" }] }, TODAY)).toEqual([
      "0% until Mar 15, 2027 on $800.00",
    ]);
    expect(utilizationOf(base)).toBeCloseTo(0.248);
    expect(utilizationOf({ balanceCents: 5, creditLimitCents: 0 })).toBeNull();
    const keys = [
      dueSortKey({ ...base, dueDay: null }, TODAY),
      dueSortKey({ ...base, balanceCents: 0 }, TODAY),
      dueSortKey({ ...base, dueDay: 25 }, TODAY),
      dueSortKey({ ...base, dueDay: 8 }, TODAY),
    ].sort();
    expect(keys).toEqual(["02026-12-08", "02026-12-25", "1", "2"]);
  });

  it("uses the card's own fee, else the fee in its terms", () => {
    const row = { creditLimitCents: 1, apr: 0.2, annualFeeCents: null };
    expect(cardFactsFrom(row, { annualFeeCents: 9_500 }, 10, []).annualFeeCents).toBe(9_500);
    expect(cardFactsFrom({ ...row, annualFeeCents: 0 }, { annualFeeCents: 9_500 }, 10, []).annualFeeCents).toBe(0);
    expect(cardFactsFrom(row, undefined, 10, []).annualFeeCents).toBe(0);
  });
});
