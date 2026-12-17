import { describe, expect, it } from "vitest";
import { cardFactsFrom, cardFlags, dueSortKey, nextPayment, paymentToClearPromo, promoPayoffAdvice, specialRateLines, utilizationOf, type CardFacts } from "./card-panel";

const TODAY = "2026-12-05";
const base: CardFacts = { balanceCents: 124_000, creditLimitCents: 500_000, apr: 0.2499, dueDay: 18, annualFeeCents: 0, promotions: [] };

describe("card panel", () => {
  it("next payment: the statement when there is one, else an estimate from the due day", () => {
    const stmt = { ...base, statementBalanceCents: 100_000, statementDate: "2026-11-20", payStrategy: "statement_full" as const };
    expect(nextPayment(stmt, TODAY)).toEqual({ amountCents: 100_000, dueDate: "2026-12-18", detail: "statement balance, avoids interest", extraCents: 0 });
    const min = nextPayment({ ...stmt, payStrategy: "minimum" }, TODAY);
    expect(min).toMatchObject({ dueDate: "2026-12-18", detail: "minimum · $1,000.00 avoids interest" });
    expect(nextPayment(base, TODAY)).toMatchObject({ dueDate: "2026-12-18", detail: "estimated minimum" });
    expect(nextPayment({ ...base, payStrategy: "statement_full" }, TODAY)).toEqual({ amountCents: null, dueDate: "2026-12-18", detail: "your statement balance", extraCents: 0 });
    expect(nextPayment({ ...base, balanceCents: 0 }, TODAY)).toEqual({ nothingDue: "Nothing owed" });
    expect(nextPayment({ ...base, dueDay: null }, TODAY)).toBeNull();
    expect(nextPayment({ ...base, statementBalanceCents: 0, statementDate: "2026-11-20", statementDay: 20 }, TODAY)).toEqual({
      nothingDue: "Nothing due this cycle; next statement closes Dec 20",
    });
  });

  it("marked paid: what's paid comes off the next payment; paid in full shows as paid, with no due-soon label", () => {
    // $1,000 statement, closed Nov 20, due Dec 18; the card owed $1,240 before paying.
    const stmt = { ...base, statementBalanceCents: 100_000, statementDate: "2026-11-20", statementDay: 20, payStrategy: "statement_full" as const, dueDay: 7 };
    const part = nextPayment({ ...stmt, balanceCents: 84_000, payments: [{ dueOn: "2026-12-07", paidOn: "2026-12-02", amountCents: 40_000 }] }, TODAY);
    expect(part).toMatchObject({ amountCents: 60_000, paidCents: 40_000, dueDate: "2026-12-07" });
    // Paid in full; $240 of new charges since are not this statement.
    const full = { ...stmt, balanceCents: 24_000, payments: [{ dueOn: "2026-12-07", paidOn: "2026-12-02", amountCents: 100_000 }] };
    expect(nextPayment(full, TODAY)).toMatchObject({ amountCents: 0, paidCents: 100_000 });
    expect(cardFlags(full, TODAY).map((f) => f.text)).toEqual(["Paid for Dec 7", "Pays in full"]);
    // Paid before the statement closed: already in its balance, so nothing comes off.
    expect(nextPayment({ ...stmt, payments: [{ dueOn: "2026-12-07", paidOn: "2026-11-19", amountCents: 40_000 }] }, TODAY)).toMatchObject({ amountCents: 100_000 });
    // No statement entered: the estimate is from the balance before paying; paying it leaves nothing.
    const est = { ...base, payStrategy: "minimum" as const, dueDay: 7 };
    const min = (nextPayment(est, TODAY) as { amountCents: number }).amountCents;
    expect(nextPayment({ ...est, balanceCents: base.balanceCents - min, payments: [{ dueOn: "2026-12-07", paidOn: TODAY, amountCents: min }] }, TODAY)).toMatchObject({ amountCents: 0, paidCents: min });
  });

  it("labels: missing due day and due soon first, then autopay and how you pay", () => {
    expect(cardFlags({ ...base, dueDay: null }, TODAY)[0]).toEqual({ text: "No due day — add it", tone: "bad", fixField: "dueDay" });
    expect(cardFlags({ ...base, dueDay: 7 }, TODAY)[0]).toEqual({ text: "Due in 2 days", tone: "bad" });
    expect(cardFlags({ ...base, dueDay: 10 }, TODAY)[0]).toEqual({ text: "Due in 5 days", tone: "warn" });
    // Autopay: no "due soon" nag.
    expect(cardFlags({ ...base, dueDay: 7, autopay: true, payStrategy: "statement_full" }, TODAY).map((f) => f.text)).toEqual(["Autopay on", "Pays in full"]);
    expect(cardFlags({ ...base, payStrategy: "minimum", payStrategySetting: "minimum" }, TODAY).map((f) => f.text)).toEqual(["Pays the minimum"]);
    expect(cardFlags({ ...base, payStrategy: "minimum", payStrategySetting: "auto" }, TODAY).map((f) => f.text)).toEqual(["Pays the minimum while 0%"]);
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

  it("on the minimum during a 0% rate: shows the minimum, and what to pay monthly to clear it in time", () => {
    const slate: CardFacts = {
      ...base,
      balanceCents: 1_251_116,
      creditLimitCents: 2_000_000,
      apr: 0.2549,
      dueDay: 27,
      statementDay: 2,
      statementBalanceCents: 1_251_116,
      statementDate: "2026-12-02",
      payStrategy: "minimum",
      promotions: [{ kind: "intro_apr", endsOn: "2028-03-02", promoApr: 0 }],
    };
    expect(nextPayment(slate, TODAY)).toMatchObject({ amountCents: 12_511, dueDate: "2026-12-27", extraCents: 0 });
    // Paid off a month early, as the plan aims: Dec 27, 2026 through Jan 27, 2028 is 14 payments.
    expect(promoPayoffAdvice(slate, TODAY)).toEqual([{ label: "0% rate", balanceCents: 1_251_116, endsOn: "2028-03-02", payoffBy: "2028-01-27", payments: 14, monthlyCents: 89_366, regularCents: 0, onTrack: false }]);
    // With $770 extra a month it's on track. The whole balance is at 0%, so no "avoids interest".
    const extra = { ...slate, extraPaymentCents: 77_000 };
    expect(nextPayment(extra, TODAY)).toMatchObject({ amountCents: 89_511, extraCents: 77_000, detail: "minimum · includes $770.00 extra · 0% until Mar 2, 2028" });
    expect(promoPayoffAdvice(extra, TODAY)[0].onTrack).toBe(true);
    // Paying in full: no advice needed.
    expect(promoPayoffAdvice({ ...slate, payStrategy: "statement_full" }, TODAY)).toEqual([]);
  });

  it("part of the card at 0%: the regular balance is paid first, so clearing the 0% part takes more", () => {
    // $1,000 at the regular rate (0% APR here to keep the numbers round) + $600 at 0% over 4 payments: $400 a month.
    expect(paymentToClearPromo(100_000, 0, 60_000, 0, 4)).toBe(40_000);
    expect(paymentToClearPromo(0, 0.25, 60_000, 0, 4)).toBe(15_000);
    const card: CardFacts = {
      ...base,
      balanceCents: 160_000,
      apr: 0,
      dueDay: 10,
      payStrategy: "minimum",
      extraPaymentCents: 13_000, // $25 minimum + $130 = $155: enough for $600 / 4, not with $1,000 paid first
      promotions: [{ kind: "balance_transfer", endsOn: "2027-03-10", balanceCents: 60_000, promoApr: 0 }],
    };
    // Paid off a month early (by Feb 10): 3 payments, so $1,600 / 3.
    const [a] = promoPayoffAdvice(card, TODAY);
    expect(a).toMatchObject({ payoffBy: "2027-02-10", payments: 3, regularCents: 100_000, monthlyCents: 53_334, onTrack: false });
  });

  it("split (Automatic with part at 0%): shows the regular part in full + the 0% share", () => {
    const card: CardFacts = {
      ...base,
      balanceCents: 500_000,
      apr: 0.25,
      dueDay: 10,
      statementDay: 15,
      statementBalanceCents: 500_000,
      statementDate: "2026-11-15",
      payStrategy: "split",
      payStrategySetting: "auto",
      promotions: [{ kind: "deferred_interest", endsOn: "2027-05-10", balanceCents: 20_000, promoApr: 0 }],
    };
    expect(nextPayment(card, TODAY)).toMatchObject({ amountCents: 483_334, dueDate: "2026-12-10" });
    expect(cardFlags(card, TODAY).map((f) => f.text)).toContain("Pays the regular part in full + the 0% part on time");
    expect(promoPayoffAdvice(card, TODAY)[0]).toMatchObject({ onTrack: true });
  });

  it("uses the card's own fee, else the fee in its terms", () => {
    const row = { creditLimitCents: 1, apr: 0.2, annualFeeCents: null };
    expect(cardFactsFrom(row, { annualFeeCents: 9_500 }, 10, []).annualFeeCents).toBe(9_500);
    expect(cardFactsFrom({ ...row, annualFeeCents: 0 }, { annualFeeCents: 9_500 }, 10, []).annualFeeCents).toBe(0);
    expect(cardFactsFrom(row, undefined, 10, []).annualFeeCents).toBe(0);
  });
});
