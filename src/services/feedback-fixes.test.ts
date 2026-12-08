import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAllConnections } from "@/db/client";
import { createProfile, openProfileDb } from "@/profiles";
import { cardMinimumDue, estimateMinimumDue, statementPayment } from "@/core/statements";
import { nextChargeDate } from "@/core/bills";
import { buildAlerts } from "@/core/alerts";
import { buildDebts } from "./debt";
import { addCreditCard, addLoan, updateBalances, updateCardSettings } from "./setup";
import { creditCards, loans } from "@/db/schema";

let dir: string;
let n = 0;
async function makeTestDb() {
  const p = await createProfile({ name: `Feedback test ${++n}` });
  return (await openProfileDb(p.id)).db;
}
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-feedback-"));
  process.env.DATA_DIR = dir;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("minimum payment due", () => {
  it("is 1% of the statement + interest + fees, at least $25, at most the statement", () => {
    // $2,000 at 24%: 1% = $20, interest = $40, fees $35 → $95
    expect(estimateMinimumDue({ statementBalanceCents: 200_000, apr: 0.24, feesCents: 3_500 })).toBe(9_500);
    // Paid in full: no interest is charged → 1% + fees, floored at $25
    expect(estimateMinimumDue({ statementBalanceCents: 200_000, apr: 0.24, chargesInterest: false })).toBe(2_500);
    expect(estimateMinimumDue({ statementBalanceCents: 1_500, apr: 0.24 })).toBe(1_500);
    expect(estimateMinimumDue({ statementBalanceCents: 0, apr: 0.24 })).toBe(0);
  });
  it("follows the latest statement over a minimum typed at setup", () => {
    const card = { balanceCents: 300_000, apr: 0.24, statementBalanceCents: 200_000, minPaymentCents: 5_000 };
    expect(cardMinimumDue(card)).toBe(6_000);
    expect(cardMinimumDue({ ...card, statementBalanceCents: null })).toBe(5_000);
    expect(cardMinimumDue({ ...card, statementBalanceCents: null, minPaymentCents: null })).toBe(9_000);
  });
  it("shows the minimum and the interest-free amount to minimum payers", () => {
    const base = { statementBalanceCents: 200_000, statementDate: "2026-11-20", dueDay: 15, balanceCents: 250_000, apr: 0.24, today: "2026-12-10" };
    expect(statementPayment({ ...base, payStrategy: "minimum" })).toMatchObject({ amountCents: 200_000, minimumCents: 6_000, payInFull: false });
    const card = { id: 1, name: "Card", creditLimitCents: 1_000_000, ...base, payStrategy: "minimum" as const };
    const [alert] = buildAlerts({ today: base.today, cards: [card], activations: [], promotions: [], recurring: [] }).filter((a) => a.kind === "statement_due");
    expect(alert.message).toContain("pay at least $60.00 by Dec 15, 2026 ($2,000.00 avoids interest)");
  });
  it("leaves cards paid in full out of the payoff plan", () => {
    const card = (payStrategy: "statement_full" | "minimum") =>
      ({ id: 1, apr: 0.24, minPaymentCents: null, statementBalanceCents: 100_000, payStrategy, account: { name: "Card", balanceCents: 120_000 }, promotions: [] }) as never;
    expect(buildDebts({ cards: [card("statement_full")], loans: [] }, "2026-12-05")).toHaveLength(0);
    const [d] = buildDebts({ cards: [card("minimum")], loans: [] }, "2026-12-05");
    expect(d.minPaymentCents).toBe(3_000); // $10 + $20 interest
  });
});

describe("next charge on a card's due date", () => {
  it("uses the item's own date when it has one", () => {
    expect(nextChargeDate({ nextChargeOn: "2026-11-03", frequency: "monthly" }, 20, "2026-12-05")).toBe("2027-01-03");
  });
  it("falls back to the card due date for monthly spending without a date", () => {
    expect(nextChargeDate({ nextChargeOn: null, frequency: "monthly" }, 20, "2026-12-05")).toBe("2026-12-20");
    expect(nextChargeDate({ nextChargeOn: null, frequency: "weekly" }, 3, "2026-12-05")).toBe("2027-01-03");
    expect(nextChargeDate({ nextChargeOn: null, frequency: "annual" }, 20, "2026-12-05")).toBeNull();
    expect(nextChargeDate({ nextChargeOn: null, frequency: "monthly" }, null, "2026-12-05")).toBeNull();
  });
});

describe("card and loan inputs", () => {
  it("saves statement fees, pay strategy and a deferred-interest promo; a new statement clears the fees", async () => {
    const db = await makeTestDb();
    await addCreditCard(db, {
      last4: "1234",
      nickname: "Store",
      balanceCents: 150_000,
      statementBalanceCents: 120_000,
      statementFeesCents: 3_900,
      payStrategy: "minimum",
      creditLimitCents: 500_000,
      apr: 0.2999,
      statementDay: 20,
      dueDay: 15,
      asOf: "2026-12-05",
      promotions: [{ kind: "deferred_interest", endsOn: "2027-06-30", promoApr: 0, balanceCents: 80_000, originalAmountCents: 100_000, purchasedOn: "2026-01-02", retroApr: 0.2999 }],
    });
    const [row] = await db.select().from(creditCards);
    expect(row).toMatchObject({ statementFeesCents: 3_900, payStrategy: "minimum", statementDate: "2026-11-20" });

    await updateBalances(db, [], [{ accountId: row.accountId, statementBalanceCents: 120_000, asOf: "2026-12-06" }]);
    expect((await db.select().from(creditCards))[0].statementFeesCents).toBe(3_900); // same statement
    await updateBalances(db, [], [{ accountId: row.accountId, statementBalanceCents: 90_000, asOf: "2026-12-21" }]);
    expect((await db.select().from(creditCards))[0].statementFeesCents).toBeNull(); // new statement

    await updateCardSettings(db, { cardId: row.id, statementDay: 20, dueDay: 15, payStrategy: "statement_full", statementFeesCents: 9_500, autopay: true });
    expect((await db.select().from(creditCards))[0]).toMatchObject({ payStrategy: "statement_full", statementFeesCents: 9_500, autopay: true });
  });
  it("saves the federal loan type, and drops it for private loans", async () => {
    const db = await makeTestDb();
    const base = { institution: "Nelnet", loanType: "student" as const, balanceCents: 500_000, rate: 0.045, monthlyPaymentCents: 6_000 };
    await addLoan(db, { ...base, name: "1-01", studentLoanKind: "federal", federalLoanType: "direct_subsidized" });
    await addLoan(db, { ...base, name: "P", studentLoanKind: "private", federalLoanType: "direct_unsubsidized" });
    const rows = await db.select().from(loans);
    expect(rows.map((r) => r.federalLoanType)).toEqual(["direct_subsidized", null]);
  });
});
