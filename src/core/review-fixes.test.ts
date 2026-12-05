import { describe, expect, it } from "vitest";
import { compareStrategies, deferredPromoMonths, planPayoff, type Debt } from "./payoff";
import { formatPct } from "./money";
import { monthsBetween, rollForward } from "./dates";
import { buildDebts } from "@/services/debt";

describe("whole-src review fixes", () => {
  it("#1 a deferred promo ending this month is paid before any back-charge", () => {
    const debts = buildDebts(
      {
        cards: [
          {
            id: 1,
            apr: 0.2999,
            minPaymentCents: 3_500,
            account: { name: "Store card", balanceCents: 100_000 },
            promotions: [
              { id: 9, kind: "deferred_interest", promoApr: 0, balanceCents: 100_000, endsOn: "2026-12-29", purchasedOn: "2025-12-29", retroApr: 0.2999, completed: false },
            ],
          },
        ],
        loans: [],
      } as never,
      "2026-12-04",
    );
    const plan = planPayoff(debts, 150_000, "avalanche");
    expect(plan.totalInterestCents).toBe(0);
    expect(plan.months).toBe(1);
  });

  it("#1 back-charge lands after the last promo month if a balance is left", () => {
    const d: Debt = { id: 1, name: "Store", balanceCents: 100_000, apr: 0, minPaymentCents: 10_000, promoMonths: 2, afterPromoApr: 0, deferredInterestCents: 5_000 };
    const plan = planPayoff([d], 10_000, "avalanche");
    // After month 2's payment 80,000 is left → +5,000 back-interest.
    expect(plan.timeline[1]).toBe(85_000);
    expect(plan.totalInterestCents).toBe(5_000);
  });

  it("#2 avalanche re-ranks when a 0% promo ends", () => {
    const promo: Debt = { id: "bt", name: "BT", balanceCents: 300_000, apr: 0, afterPromoApr: 0.29, promoMonths: 1, minPaymentCents: 5_000 };
    const loan: Debt = { id: "loan", name: "Loan", balanceCents: 300_000, apr: 0.06, minPaymentCents: 5_000 };
    const plan = planPayoff([promo, loan], 60_000, "avalanche");
    expect(plan.order[0].id).toBe("bt"); // the 29% balance gets the extra from month 2 on
    const { interestSavedByAvalancheCents } = compareStrategies([promo, loan], 60_000);
    expect(interestSavedByAvalancheCents).toBeGreaterThanOrEqual(0);
  });

  it("#3 formatPct keeps real zeros", () => {
    expect(formatPct(0.3, 0)).toBe("30%");
    expect(formatPct(0.1, 0)).toBe("10%");
    expect(formatPct(0.2499)).toBe("24.99%");
    expect(formatPct(0.25)).toBe("25%");
    expect(formatPct(0.205)).toBe("20.5%");
    expect(formatPct(0)).toBe("0%");
  });

  it("#4 a bill on the 31st stays on month-ends after February", () => {
    expect(rollForward("2026-01-31", "monthly", "2026-04-01")).toBe("2026-04-30");
    expect(rollForward("2026-01-31", "monthly", "2026-05-01")).toBe("2026-05-31");
    expect(rollForward("2024-02-29", "annual", "2025-01-01")).toBe("2025-02-28");
    expect(rollForward("2024-02-29", "annual", "2028-01-01")).toBe("2028-02-29");
  });

  it("#8 back-interest counts the whole deal when no purchase date is known", () => {
    expect(deferredPromoMonths({ endsOn: "2027-02-04", today: "2026-12-04" }, monthsBetween)).toBe(6);
    expect(deferredPromoMonths({ endsOn: "2027-08-04", today: "2026-12-04" }, monthsBetween)).toBe(12);
    expect(deferredPromoMonths({ purchasedOn: "2026-02-04", endsOn: "2027-02-04", today: "2026-12-04" }, monthsBetween)).toBe(12);
  });
});
