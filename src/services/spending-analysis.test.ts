import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { revertBatch } from "@/db/history";
import { transactions } from "@/db/schema";
import { debitCsv } from "@/importers/__fixtures__/debit-csv";
import { createProfile, openProfileDb } from "@/profiles";
import { addExpense } from "./expenses";
import { commitImport } from "./import";
import { estimateSpending } from "./plan";
import { addAccount, addCreditCard } from "./setup";
import { loadDebitAnalysis, setMerchantRule, setOneOff, setPlanAmount } from "./spending-analysis";

const TODAY = "2026-12-07";
let dir: string;
let db: DB;
let checking: number;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-debit-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Debit test" })).id)).db;
  checking = (await addAccount(db, { name: "TD Checking", type: "checking", balanceCents: 100_000 })).result.id;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const analysis = async () => (await loadDebitAnalysis(db, checking, TODAY)).analysis!;
const row = async (cat: string) => (await analysis()).rows.find((r) => r.category === cat);

describe("debit spending from a checking import", () => {
  it("guesses categories on import, then plans by category", async () => {
    await commitImport(db, debitCsv(["2026-09", "2026-10", "2026-11"], "2026-12"), { accountId: checking, fileName: "td.csv" });
    const cats = new Map((await db.select().from(transactions)).map((t) => [t.merchant, t.category]));
    expect(cats.get("KROGER #412 CINCINNATI OH")).toBe("groceries");
    expect(cats.get("DOORDASH*CHIPOTLE")).toBe("dining");
    expect(cats.get("ATM WITHDRAWAL 1234 MAIN ST")).toBe("cash");

    const a = await analysis();
    expect(a.months).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(await row("groceries")).toMatchObject({ monthly: [44_000, 44_500, 45_000], plannedCents: 44_500, trend: "steady" });
    expect(await row("gas")).toMatchObject({ trend: "rising", plannedCents: 12_000 });
    expect((await row("dining"))!.trend).toBe("swings");
    expect(a.pending.map((p) => p.merchant)).toEqual(["BEST BUY"]);
    expect(a.leftOut).toMatchObject({ transfers: 3, moneyIn: 3 });
  });

  it("puts the debit total in the plan, as Debit spending when that's all there is", async () => {
    const a = await analysis();
    const est = await estimateSpending(db, [], TODAY, null);
    expect(est).toMatchObject({ source: "debit", label: "Debit spending", monthlyCents: a.totalCents });
    expect(est.detail).toBe("From TD Checking, September 2026 – November 2026");
  });

  it("marks a one-off, moves a store and sets your own amount, each undoable", async () => {
    const tv = (await analysis()).pending[0];
    const { batchId: oneOff } = await setOneOff(db, tv.id, "one_off", tv.merchant);
    expect((await analysis()).irregular).toMatchObject({ suggestedCents: 21_500 });

    const { batchId: moved } = await setMerchantRule(db, "STARBUCKS", "groceries", "Starbucks");
    expect((await row("groceries"))!.merchants.map((m) => m.key)).toContain("starbucks");
    const [sb] = await db.select().from(transactions).where(eq(transactions.merchant, "STARBUCKS"));
    expect(sb.category).toBe("groceries");
    await revertBatch(db, moved);
    expect((await db.select().from(transactions).where(eq(transactions.id, sb.id)))[0].category).toBe("dining");

    await setPlanAmount(db, checking, "groceries", 50_000, "Groceries");
    expect(await row("groceries")).toMatchObject({ plannedCents: 50_000, overridden: true });
    await setPlanAmount(db, checking, "groceries", null, "Groceries");
    expect((await row("groceries"))!.overridden).toBe(false);

    await revertBatch(db, oneOff);
    expect((await analysis()).irregular.items).toEqual([]);
  });

  it("leaves out a store marked not spending", async () => {
    await setMerchantRule(db, "ATM WITHDRAWAL 1234 MAIN ST", "not_spending", "ATM");
    const a = await analysis();
    expect(a.rows.find((r) => r.category === "cash")).toBeUndefined();
    expect(a.leftOut.notSpending).toBe(3);
  });

  it("with cards too, adds their spending as before and keeps the Everyday spending name", async () => {
    const card = (await addCreditCard(db, { nickname: "Visa", last4: "4444", balanceCents: 0, creditLimitCents: 100_000, apr: 0.2 })).result;
    await addExpense(db, { date: "2026-11-10", amountCents: 20_000, category: "dining", accountId: card.accountId, description: "Dinner" });
    const debit = (await analysis()).totalCents;
    const est = await estimateSpending(db, [], TODAY, null);
    expect(est.label).toBeUndefined();
    expect(est.monthlyCents).toBe(debit + 20_000);
    expect(est.detail).toMatch(/^Debit \$[\d,.]+ \(from TD Checking, September 2026 – November 2026\) \+ \$200\.00 other spending/);
  });
});
