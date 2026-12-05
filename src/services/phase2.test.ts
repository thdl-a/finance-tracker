import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { creditCards, rothPhaseouts } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { rothEligibility } from "@/core/retirement";
import { statementCloseDate, statementDueDate, statementPayment } from "@/core/statements";
import { setAside, missingCommonBills } from "@/core/bills";
import { budgetsNeedingAttention, budgetStatuses } from "@/core/budgets";
import { buildAlerts } from "@/core/alerts";
import { advance, monthlyEquivalent } from "@/core/dates";
import { addAccount, addCreditCard, addRetirementAccount, updateBalances } from "./setup";
import { addExpense } from "./expenses";
import { clearBudget, loadBudgetStatuses, setBudget } from "./budgets";
import { loadRetirement, saveRothEligibility } from "./retirement";

const SINGLE = { lowerCents: 153_000_00, upperCents: 168_000_00, limitCents: 750_000 };

describe("rothEligibility", () => {
  it("full below the range, none at or above the top", () => {
    expect(rothEligibility({ magiCents: 100_000_00, ...SINGLE })).toEqual({ status: "full", limitCents: 750_000 });
    expect(rothEligibility({ magiCents: 168_000_00, ...SINGLE }).status).toBe("none");
  });
  it("reduces linearly, rounding up to $10 with a $200 minimum", () => {
    expect(rothEligibility({ magiCents: 160_500_00, ...SINGLE }).limitCents).toBe(375_000);
    expect(rothEligibility({ magiCents: 161_000_00, ...SINGLE }).limitCents).toBe(350_000);
    expect(rothEligibility({ magiCents: 160_003_00, ...SINGLE }).limitCents).toBe(400_000); // $3,998.50 rounds up to $4,000
    expect(rothEligibility({ magiCents: 167_900_00, ...SINGLE }).limitCents).toBe(20_000);
  });
});

describe("statements, bills, budgets", () => {
  it("finds the statement close and due dates", () => {
    expect(statementCloseDate("2026-12-04", 20)).toBe("2026-11-20");
    expect(statementCloseDate("2026-12-04", null)).toBeNull();
    expect(statementDueDate("2026-11-20", 15)).toBe("2026-12-15");
    expect(statementDueDate("2026-11-20", 25)).toBe("2026-11-25");
  });
  it("statementPayment hides when paid off or past due", () => {
    const base = { statementBalanceCents: 50_000, statementDate: "2026-11-20", dueDay: 15, balanceCents: 60_000, today: "2026-12-04" };
    expect(statementPayment(base)).toMatchObject({ amountCents: 50_000, dueDate: "2026-12-15", daysLeft: 11 });
    expect(statementPayment({ ...base, balanceCents: 0 })).toBeNull();
    expect(statementPayment({ ...base, today: "2026-12-16" })).toBeNull();
  });
  it("alerts within 7 days unless autopay", () => {
    const card = { id: 1, name: "Card", balanceCents: 60_000, creditLimitCents: 1_000_000, dueDay: 15, statementBalanceCents: 50_000, statementDate: "2026-11-20", payStrategy: "statement_full" as const };
    const run = (today: string, autopay: boolean) =>
      buildAlerts({ today, cards: [{ ...card, autopay }], activations: [], promotions: [], recurring: [] }).filter((a) => a.kind === "statement_due");
    expect(run("2026-12-10", false)[0].message).toContain("pay $500.00 by Dec 15, 2026");
    expect(run("2026-12-10", true)).toHaveLength(0);
    expect(run("2026-12-04", false)).toHaveLength(0);
  });
  it("semiannual frequency and set-aside", () => {
    expect(advance("2026-01-31", "semiannual")).toBe("2026-07-31");
    expect(monthlyEquivalent(60_000, "semiannual")).toBe(10_000);
    const s = setAside(
      [
        { name: "Car registration", amountCents: 12_000, frequency: "annual", nextChargeOn: "2027-03-01" },
        { name: "Insurance", amountCents: 60_000, frequency: "semiannual", nextChargeOn: "2026-12-20" },
        { name: "Rent", amountCents: 100_000, frequency: "monthly" },
      ],
      "2026-12-04",
    );
    expect(s.monthlyCents).toBe(11_000);
    expect(s.next).toEqual({ name: "Insurance", amountCents: 60_000, date: "2026-12-20" });
  });
  it("hides common bills already entered", () => {
    const keys = missingCommonBills([{ name: "Comcast internet" }, { name: "Electric bill" }]).map((b) => b.key);
    expect(keys).not.toContain("internet");
    expect(keys).not.toContain("electric");
    expect(keys).toContain("gym");
  });
  it("budget attention list: over or at least 80%", () => {
    const st = budgetStatuses(
      [
        { category: "dining", monthlyLimitCents: 10_000 },
        { category: "groceries", monthlyLimitCents: 10_000 },
        { category: "gas", monthlyLimitCents: 10_000 },
      ],
      new Map([["dining", 12_000], ["groceries", 8_000], ["gas", 7_999]]),
    );
    expect(budgetsNeedingAttention(st).map((s) => s.category)).toEqual(["dining", "groceries"]);
  });
});

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-phase2-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Phase2" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("budgets service", () => {
  it("compares this month's non-transfer spending, sets, clears and undoes", async () => {
    const { result: checking } = await addAccount(db, { name: "Checking", type: "checking", balanceCents: 100_000 });
    await addExpense(db, { date: "2026-12-02", amountCents: 6_000, category: "dining", accountId: checking.id });
    await addExpense(db, { date: "2026-12-03", amountCents: 3_000, category: "dining", accountId: checking.id });
    await addExpense(db, { date: "2026-11-30", amountCents: 9_999, category: "dining", accountId: checking.id });
    await setBudget(db, { category: "dining", monthlyLimitCents: 10_000 });
    await setBudget(db, { category: "dining", monthlyLimitCents: 8_000 }); // update, not duplicate
    const [b] = await loadBudgetStatuses(db, "2026-12");
    expect(b).toMatchObject({ category: "dining", limitCents: 8_000, spentCents: 9_000, over: true });
    const { batchId } = await clearBudget(db, "dining");
    expect(await loadBudgetStatuses(db, "2026-12")).toHaveLength(0);
    await revertBatch(db, batchId);
    expect(await loadBudgetStatuses(db, "2026-12")).toHaveLength(1);
    await expect(setBudget(db, { category: "gas", monthlyLimitCents: 0 })).rejects.toThrow();
  });
});

describe("statement balance on cards", () => {
  it("updates through Update balances and is undoable", async () => {
    const { result: card } = await addCreditCard(db, { last4: "1234", balanceCents: 80_000, creditLimitCents: 500_000, apr: 0.2, statementDay: 20, dueDay: 15 });
    const { batchId } = await updateBalances(db, [], [{ accountId: card.accountId, statementBalanceCents: 70_000, asOf: "2026-12-04" }]);
    const [row] = await db.select().from(creditCards).where(eq(creditCards.id, card.id));
    expect(row).toMatchObject({ statementBalanceCents: 70_000, statementDate: "2026-11-20" });
    await revertBatch(db, batchId);
    const [back] = await db.select().from(creditCards).where(eq(creditCards.id, card.id));
    expect(back.statementBalanceCents).toBeNull();
  });
});

describe("Roth eligibility in retirement view", () => {
  const fmt = (c: number) => `$${c / 100}`;
  it("seeds ranges, reduces the limit when partially eligible, and flags missing years", async () => {
    const ranges = await db.select().from(rothPhaseouts);
    expect(ranges.filter((r) => r.year === 2026)).toHaveLength(5);
    await addRetirementAccount(db, { kind: "roth_ira", name: "Roth", balanceCents: 0 });
    let v = await loadRetirement(db, fmt, "2026-06-15");
    expect(v.eligibility.input).toBeNull();
    expect(v.roth[0].plan.limitCents).toBe(750_000);

    await saveRothEligibility(db, { year: 2026, filingStatus: "single", magiCents: 160_500_00 });
    v = await loadRetirement(db, fmt, "2026-06-15");
    expect(v.eligibility.result).toMatchObject({ status: "partial", limitCents: 375_000 });
    expect(v.roth[0].plan.roomLeftCents).toBe(375_000);

    await saveRothEligibility(db, { year: 2026, filingStatus: "single", magiCents: 200_000_00 });
    v = await loadRetirement(db, fmt, "2026-06-15");
    expect(v.eligibility.result?.status).toBe("none");
    expect(v.roth[0].plan.roomLeftCents).toBe(0);

    v = await loadRetirement(db, fmt, "2028-06-15");
    expect(v.eligibility.rangesEntered).toBe(false);
  });
});

describe("code review fixes", () => {
  it("statement reminder never asks for more than the current balance", () => {
    const pay = statementPayment({ statementBalanceCents: 150_000, statementDate: "2026-11-20", dueDay: 15, balanceCents: 20_000, today: "2026-12-04" });
    expect(pay?.amountCents).toBe(20_000);
  });

  it("bill checklist matches whole words", async () => {
    const { missingCommonBills, containsWord } = await import("@/core/bills");
    expect(containsWord("automobile insurance", "mobile")).toBe(false);
    expect(containsWord("t-mobile", "t-mobile")).toBe(true);
    const keys = missingCommonBills([{ name: "Automobile insurance" }, { name: "Domain registration" }]).map((b) => b.key);
    expect(keys).toContain("phone");
    expect(keys).toContain("car_registration");
    expect(missingCommonBills([{ name: "Verizon Wireless" }]).map((b) => b.key)).not.toContain("phone");
  });

  it("budget bar stays at 0 when refunds exceed spending", async () => {
    const { budgetStatuses } = await import("@/core/budgets");
    const [s] = budgetStatuses([{ category: "dining", monthlyLimitCents: 10_000 }], new Map([["dining", -5_000]]));
    expect(s).toMatchObject({ spentCents: 0, ratio: 0, remainingCents: 10_000 });
  });
});
