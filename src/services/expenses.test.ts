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
import { setRowCategory, setRowChoice, updateRows } from "./spending-analysis";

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

  it("leaves moved money out of the total, and lets you correct a bank row", async () => {
    const { result: main } = await addAccount(db, { name: "Main checking", type: "checking", balanceCents: 100_000 });
    const { result: spare } = await addAccount(db, { name: "Spare checking", type: "checking", balanceCents: 100_000 });
    const bank = (date: string, amountCents: number, text: string, accountId: number) => ({
      date, amountCents, amountUsdCents: amountCents, merchant: text, description: text, accountId, source: "simplefin" as const, externalId: `t-${date}-${text}`,
    });
    const [coffee, pay, out, into, deli] = await db
      .insert(transactions)
      .values([
        bank("2027-06-03", 650, "CORNER COFFEE", main.id),
        bank("2027-06-04", -200_000, "ACME PAYROLL", main.id),
        bank("2027-06-05", 30_000, "Zelle payment to SAM", main.id),
        bank("2027-06-05", -30_000, "ZELLE RECEIVED SAM", spare.id),
        bank("2027-06-07", 1_200, "DELI EXPRESS", main.id),
      ])
      .returning();
    const june = () => listExpenses(db, { from: "2027-06-01", to: "2027-06-30" });

    let list = await june();
    expect(list.totalCents).toBe(1_850);
    expect(new Map(list.moved.map((t) => [t.id, t.moved]))).toEqual(
      new Map([
        [pay.id, "money_in"],
        [out.id, "own_accounts"],
        [into.id, "own_accounts"],
      ]),
    );
    expect(list.movedOutCents).toBe(30_000);
    expect(list.movedInCents).toBe(230_000);

    // Not spending, then back.
    const { batchId } = await setRowChoice(db, deli.id, "moved");
    list = await june();
    expect(list.totalCents).toBe(650);
    expect(list.moved.find((t) => t.id === deli.id)?.moved).toBe("marked");
    await revertBatch(db, batchId);
    expect((await june()).totalCents).toBe(1_850);

    // A category for one row, then for the merchant.
    await setRowCategory(db, coffee.id, "dining", false);
    expect((await june()).rows.find((t) => t.id === coffee.id)?.category).toBe("dining");
    await setRowCategory(db, deli.id, "groceries", true);
    const [d] = await db.select().from(transactions).where(eq(transactions.id, deli.id));
    expect(d.category).toBe("groceries");
  });

  it("searches, and changes several rows at once as one undoable change", async () => {
    const { result: acct } = await addAccount(db, { name: "Search checking", type: "checking", balanceCents: 0 });
    const add = (amountCents: number, description: string) =>
      addExpense(db, { date: "2027-08-04", amountCents, category: "other", accountId: acct.id, description }).then((r) => r.result.id);
    const a = await add(900, "Corner Bakery");
    const b = await add(1_100, "Bakery on Main");
    await add(2_000, "Fuel stop");
    const aug = (q?: string) => listExpenses(db, { from: "2027-08-01", to: "2027-08-31", q });

    expect((await aug("bakery")).rows.map((t) => t.id).sort()).toEqual([a, b].sort());
    expect((await aug("  BAKERY ")).totalCents).toBe(2_000);

    const { batchId } = await updateRows(db, [a, b], { category: "dining" });
    expect((await aug("bakery")).rows.every((t) => t.category === "dining")).toBe(true);
    await updateRows(db, [a], { choice: "moved" });
    expect((await aug()).totalCents).toBe(3_100);
    await revertBatch(db, batchId);
    expect((await aug("bakery")).rows.map((t) => t.category)).toEqual(["other"]);
    await expect(updateRows(db, [], { category: "dining" })).rejects.toThrow(/Select at least one/);
  });
});
