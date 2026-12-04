import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { cardProducts, transactions } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { addAccount, addCreditCard, addLoan } from "./setup";
import { addRotatingQuarter, loadRewards, setQuarterActivated } from "./rewards";
import { addExpense, deleteExpense, listExpenses, updateExpense } from "./expenses";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-expenses-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Expenses" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("expenses service", () => {
  it("adds, lists with category totals, edits, deletes and undoes", async () => {
    const { result: checking } = await addAccount(db, { name: "Checking", type: "checking", balanceCents: 100_000 });
    const { result: loan } = await addLoan(db, { name: "Student loan", loanType: "student", balanceCents: 100_000, rate: 0.05, monthlyPaymentCents: 5_000 });

    const { result: a } = await addExpense(db, { date: "2027-03-02", amountCents: 4_550, category: "groceries", accountId: checking.id, description: "Market" });
    await addExpense(db, { date: "2027-03-05", amountCents: 1_000, category: "groceries", accountId: checking.id });
    await addExpense(db, { date: "2027-03-06", amountCents: 2_000, category: "dining", accountId: checking.id });
    await addExpense(db, { date: "2027-04-01", amountCents: 9_900, category: "dining", accountId: checking.id });

    expect(a.source).toBe("manual");
    expect(a.isTransfer).toBe(false);
    expect(a.amountUsdCents).toBe(4_550);

    const march = await listExpenses(db, { from: "2027-03-01", to: "2027-03-31" });
    expect(march.rows).toHaveLength(3);
    expect(march.totalCents).toBe(7_550);
    expect(march.totalsByCategory[0]).toEqual({ category: "groceries", totalCents: 5_550 });
    expect((await listExpenses(db, { from: "2027-03-01", to: "2027-03-31", category: "dining" })).totalCents).toBe(2_000);

    // Not a card or bank account → rejected
    await expect(addExpense(db, { amountCents: 100, accountId: loan.accountId })).rejects.toThrow(/card or bank/);
    await expect(addExpense(db, { amountCents: 0, accountId: checking.id })).rejects.toThrow();

    await updateExpense(db, a.id, { date: "2027-03-02", amountCents: 5_000, category: "groceries", accountId: checking.id, description: "Market" });
    expect((await db.select().from(transactions).where(eq(transactions.id, a.id)))[0].amountUsdCents).toBe(5_000);

    // Imported rows: deletable, not editable
    const [csv] = await db
      .insert(transactions)
      .values({ date: "2027-03-10", amountCents: 700, amountUsdCents: 700, category: "other", accountId: checking.id, source: "csv", externalId: "x1" })
      .returning();
    await expect(updateExpense(db, csv.id, { amountCents: 1, accountId: checking.id })).rejects.toThrow(/Imported/);

    const { batchId } = await deleteExpense(db, csv.id);
    expect(await db.select().from(transactions).where(eq(transactions.id, csv.id))).toHaveLength(0);
    await revertBatch(db, batchId);
    expect(await db.select().from(transactions).where(eq(transactions.id, csv.id))).toHaveLength(1);
  });

  it("manual card expenses count toward reward cap usage", async () => {
    const [flex] = await db.select().from(cardProducts).where(eq(cardProducts.slug, "chase-freedom-flex"));
    const { result: card } = await addCreditCard(db, { cardProductId: flex.id, last4: "4321", balanceCents: 0, creditLimitCents: 500_000, apr: 0.25 });
    await addRotatingQuarter(db, { cardProductId: flex.id, year: 2027, quarter: 1, categories: ["groceries", "streaming"] });
    await setQuarterActivated(db, card.id, "2027-01-01", true);

    let data = await loadRewards(db, "2027-02-01");
    expect(data.bestByCategory.find((b) => b.category === "groceries")!.quotes[0].cardName).toContain("Freedom Flex");
    expect(data.earnedYtd.get(card.id) ?? 0).toBe(0);

    // $1,500 entered by hand on the card exhausts the shared quarterly cap.
    await addExpense(db, { date: "2027-01-10", amountCents: 150_000, category: "streaming", accountId: card.accountId });
    data = await loadRewards(db, "2027-02-01");
    expect(data.earnedYtd.get(card.id)).toBe(7_500);
    const groceries = data.bestByCategory.find((b) => b.category === "groceries")!;
    expect(groceries.quotes[0].valueRate).toBeLessThan(0.05); // cap used up → base rate
  });
});
