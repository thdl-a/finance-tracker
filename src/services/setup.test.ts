import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { cardProducts, creditCards, balanceSnapshots, accounts, cardPromotions, incomeSources } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { loadDashboard } from "./dashboard";
import { addAccount, addCreditCard, addIncome, addLoan, addRecurring, addRetirementAccount, deleteRecord, updateBalances } from "./setup";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-setup-"));
  process.env.DATA_DIR = dir;
  const p = await createProfile({ name: "Setup test" });
  db = (await openProfileDb(p.id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("setup services → dashboard", () => {
  it("builds a full picture and recalculates after a balance update", async () => {
    const [flex] = await db.select().from(cardProducts).where(eq(cardProducts.slug, "chase-freedom-flex"));
    const { result: checking } = await addAccount(db, { name: "TD Checking", type: "checking", balanceCents: 300_000, asOf: "2026-12-01" });
    const { result: card } = await addCreditCard(db, {
      cardProductId: flex.id,
      last4: "1234",
      balanceCents: 50_000,
      creditLimitCents: 500_000,
      apr: 0.2499,
      dueDay: 25,
      minPaymentCents: 3_500,
      asOf: "2026-12-01",
      promotions: [{ kind: "intro_apr", endsOn: "2027-01-10", promoApr: 0 }],
    });
    await addLoan(db, { name: "Nelnet loan 1-01", institution: "Nelnet", loanType: "student", balanceCents: 1_200_000, rate: 0.045, monthlyPaymentCents: 15_000, asOf: "2026-12-01" });
    await addRetirementAccount(db, { kind: "roth_ira", name: "Schwab Roth", balanceCents: 1_000_000, goalCents: 5_000_000, goalDate: "2035-01-01" });
    await addIncome(db, { name: "Employer", payFrequency: "biweekly", netPerPaycheckCents: 250_000, grossAnnualCents: 9_000_000 });
    await addRecurring(db, { name: "Netflix", kind: "subscription", amountCents: 1_799, nextChargeOn: "2026-12-22", paidWithAccountId: checking.id });

    let d = await loadDashboard(db, "2026-12-20");
    expect(d.netWorth.assetsCents).toBe(1_300_000);
    expect(d.netWorth.liabilitiesCents).toBe(1_250_000);
    expect(d.cards[0].name).toBe("Chase Freedom Flex ••1234");
    expect(d.alerts.map((a) => a.kind)).toEqual(expect.arrayContaining(["intro_apr_ending", "payment_due", "subscription_charge"]));

    const card0 = (await db.select().from(creditCards).where(eq(creditCards.id, card.id)))[0];
    const { batchId } = await updateBalances(db, [{ accountId: card0.accountId, balanceCents: 0, asOf: "2026-12-21" }]);
    d = await loadDashboard(db, "2026-12-21");
    expect(d.netWorth.liabilitiesCents).toBe(1_200_000);

    await revertBatch(db, batchId);
    d = await loadDashboard(db, "2026-12-21");
    expect(d.netWorth.liabilitiesCents).toBe(1_250_000);
  });

  it("rejects bad input", async () => {
    await expect(addCreditCard(db, { last4: "12a4", balanceCents: 0, creditLimitCents: 1, apr: 0.2 })).rejects.toThrow();
  });

  it("deleting a card account removes card, snapshots, promos — and undo restores them", async () => {
    const { result: card } = await addCreditCard(db, {
      nickname: "Slate",
      last4: "5555",
      balanceCents: 10_000,
      creditLimitCents: 200_000,
      apr: 0.2,
      promotions: [{ kind: "balance_transfer", endsOn: "2027-06-01", promoApr: 0 }],
    });
    const { batchId } = await deleteRecord(db, "account", card.accountId, "card Slate ••5555");
    expect(await db.select().from(cardPromotions).where(eq(cardPromotions.creditCardId, card.id))).toHaveLength(0);
    await revertBatch(db, batchId);
    expect(await db.select().from(accounts).where(eq(accounts.id, card.accountId))).toHaveLength(1);
    expect(await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, card.accountId))).toHaveLength(1);
    expect(await db.select().from(cardPromotions).where(eq(cardPromotions.creditCardId, card.id))).toHaveLength(1);
  });

  it("a paycheck split: checked when saved; deleting an account in it clears that part, and undo puts it back", async () => {
    const { result: main } = await addAccount(db, { name: "Split checking", type: "checking", balanceCents: 0 });
    const { result: hysa } = await addAccount(db, { name: "Split HYSA", type: "hysa", balanceCents: 0 });
    const job = { name: "Split job", payFrequency: "biweekly" as const, netPerPaycheckCents: 200_000, depositAccountId: main.id };
    await expect(addIncome(db, { ...job, deposit2AccountId: hysa.id, deposit2Pct: 1 })).rejects.toThrow(/less than 100%/);
    await expect(addIncome(db, { ...job, depositAccountId: null, deposit2AccountId: hysa.id, deposit2Pct: 0.2 })).rejects.toThrow(/main account first/);
    const { result: inc } = await addIncome(db, { ...job, deposit2AccountId: hysa.id, deposit2Pct: 0.2 });
    const { batchId } = await deleteRecord(db, "account", hysa.id, "account Split HYSA");
    const [after] = await db.select().from(incomeSources).where(eq(incomeSources.id, inc.id));
    expect([after.depositAccountId, after.deposit2AccountId, after.deposit2Pct]).toEqual([main.id, null, null]);
    await revertBatch(db, batchId);
    const [back] = await db.select().from(incomeSources).where(eq(incomeSources.id, inc.id));
    expect([back.deposit2AccountId, back.deposit2Pct]).toEqual([hysa.id, 0.2]);
    // The main account can be deleted too (it used to be blocked by the reference).
    await deleteRecord(db, "account", main.id, "account Split checking");
    const [noMain] = await db.select().from(incomeSources).where(eq(incomeSources.id, inc.id));
    expect(noMain.depositAccountId).toBeNull();
  });
});
