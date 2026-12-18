import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { creditCards, loans, recurringExpenses, savingsGoals, skippedFields } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { setStepSkipped } from "./plan";
import { addCreditCard, addLoan, addRecurring, addRecurringMany, addSavingsGoal, deleteRecord, loadSkippedFields, setFieldSkipped, setRecurringActive, updateCreditCard, updateLoan, updateRecurring, updateSavingsGoal } from "./setup";
import { loadSetupProgress } from "./setup-progress";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-setup-fields-"));
  process.env.DATA_DIR = dir;
  const p = await createProfile({ name: "Setup fields test" });
  db = (await openProfileDb(p.id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const skipRowsOf = (kind: string, recordId: number) =>
  db.select().from(skippedFields).where(and(eq(skippedFields.kind, kind), eq(skippedFields.recordId, recordId)));
const toAddFor = async (kind: string, id: number) => (await loadSetupProgress(db)).stillToAdd.filter((s) => s.kind === kind && s.id === id);

describe("values added later", () => {
  it("saves cards, loans, bills and goals with the new optional values empty (null, not 0)", async () => {
    const { result: card } = await addCreditCard(db, { last4: "1111", balanceCents: 1_000, creditLimitCents: null, apr: null });
    const { result: loan } = await addLoan(db, { name: "Car", loanType: "auto", balanceCents: 900_000, rate: null, monthlyPaymentCents: null });
    const { result: bill } = await addRecurring(db, { name: "Phone", kind: "bill", amountCents: null });
    const { result: goal } = await addSavingsGoal(db, { name: "Trip", targetCents: null });
    expect((await db.select().from(creditCards).where(eq(creditCards.id, card.id)))[0]).toMatchObject({ apr: null, creditLimitCents: null });
    expect((await db.select().from(loans).where(eq(loans.id, loan.id)))[0]).toMatchObject({ rate: null, monthlyPaymentCents: null });
    expect((await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, bill.id)))[0].amountCents).toBeNull();
    expect((await db.select().from(savingsGoals).where(eq(savingsGoals.id, goal.id)))[0].targetCents).toBeNull();

    // Edits keep them empty too, and fill them in.
    await updateLoan(db, loan.id, { name: "Car", loanType: "auto", balanceCents: 900_000, rate: 0.06, monthlyPaymentCents: null });
    expect((await db.select().from(loans).where(eq(loans.id, loan.id)))[0]).toMatchObject({ rate: 0.06, monthlyPaymentCents: null });
    await updateRecurring(db, bill.id, { name: "Phone", kind: "bill", amountCents: 6_500 });
    await updateSavingsGoal(db, goal.id, { name: "Trip", targetCents: null });
    expect((await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, bill.id)))[0].amountCents).toBe(6_500);
    expect((await db.select().from(savingsGoals).where(eq(savingsGoals.id, goal.id)))[0].targetCents).toBeNull();

    // Still validated when given.
    await expect(addCreditCard(db, { last4: "1112", balanceCents: 0, creditLimitCents: -1, apr: null })).rejects.toThrow();
    await expect(addLoan(db, { name: "Bad", balanceCents: 0, rate: 2, monthlyPaymentCents: null })).rejects.toThrow();

    for (const [kind, id] of [["account", card.accountId], ["account", loan.accountId], ["recurring", bill.id], ["goal", goal.id]] as const) {
      await deleteRecord(db, kind, id, "test item");
    }
  });
});

describe("still to add, skip and undo", () => {
  it("lists a card's empty fields with links, high impact first", async () => {
    const { result: card } = await addCreditCard(db, { nickname: "Slate", last4: "5555", balanceCents: 10_000, creditLimitCents: null, apr: null });
    const items = await toAddFor("card", card.id);
    expect(items.map((i) => i.field)).toEqual(["dueDay", "apr", "limit", "statementBalance", "statementDay"]); // no yearly fee, so no open date
    const apr = items.find((i) => i.field === "apr")!;
    expect(apr).toMatchObject({ name: "Slate ••5555", label: "Interest rate (APR)", step: "cards", planImpact: "high" });
    expect(apr.href).toBe(`/setup?step=cards&edit=${card.id}&field=apr#item-${card.id}`);

    const progress = await loadSetupProgress(db);
    expect(progress.laterCount.cards).toBe(5);
    expect(progress.laterCount.accounts).toBe(0);
    // High-impact items of every step come before any low one.
    const firstLow = progress.stillToAdd.findIndex((s) => s.planImpact === "low");
    expect(progress.stillToAdd.slice(firstLow).every((s) => s.planImpact === "low")).toBe(true);
    await deleteRecord(db, "account", card.accountId, "card Slate ••5555");
  });

  it("skips a field, undoes the skip, and deletes and restores skips with the card", async () => {
    const { result: card } = await addCreditCard(db, { nickname: "Charge", last4: "7777", balanceCents: 0, creditLimitCents: null, apr: 0.2, dueDay: 3 });
    expect((await toAddFor("card", card.id)).map((i) => i.field)).toContain("limit");

    // The APR always applies, so it can only be added later.
    await expect(setFieldSkipped(db, "card", card.id, "apr", true)).rejects.toThrow(/can't be skipped/);
    await expect(setFieldSkipped(db, "card", card.id, "nope", true)).rejects.toThrow();
    await expect(setFieldSkipped(db, "card", 999_999, "limit", true)).rejects.toThrow(/isn't there anymore/);

    const { batchId: skipBatch } = await setFieldSkipped(db, "card", card.id, "limit", true);
    expect(skipBatch).toBeGreaterThan(0);
    // Skipping again changes nothing.
    expect((await setFieldSkipped(db, "card", card.id, "limit", true)).batchId).toBe(0);
    expect(await loadSkippedFields(db)).toContain(`card:${card.id}:limit`);
    const progress = await loadSetupProgress(db);
    expect(progress.stillToAdd.some((s) => s.kind === "card" && s.id === card.id && s.field === "limit")).toBe(false);
    expect(progress.skippedFields).toContainEqual({ kind: "card", id: card.id, name: "Charge ••7777", field: "limit", label: "Credit limit", step: "cards" });

    // Undo the skip: it's a reminder again.
    await revertBatch(db, skipBatch);
    expect((await toAddFor("card", card.id)).map((i) => i.field)).toContain("limit");
    expect((await loadSetupProgress(db)).skippedFields.filter((s) => s.id === card.id)).toEqual([]);

    // Skip again, then delete the card: the skip goes with it, and comes back on undo.
    await setFieldSkipped(db, "card", card.id, "limit", true);
    await setFieldSkipped(db, "card", card.id, "openedOn", true);
    expect(await skipRowsOf("card", card.id)).toHaveLength(2);
    const { batchId: deleteBatch } = await deleteRecord(db, "account", card.accountId, "card Charge ••7777");
    expect(await skipRowsOf("card", card.id)).toHaveLength(0);
    const undo = await revertBatch(db, deleteBatch);
    expect(undo.ok).toBe(true);
    expect((await skipRowsOf("card", card.id)).map((r) => r.field).sort()).toEqual(["limit", "openedOn"]);
    expect((await loadSetupProgress(db)).skippedFields.filter((s) => s.id === card.id).map((s) => s.field)).toEqual(["limit", "openedOn"]);

    // Un-skip through the service.
    const { batchId: unskip } = await setFieldSkipped(db, "card", card.id, "openedOn", false);
    expect(unskip).toBeGreaterThan(0);
    expect((await skipRowsOf("card", card.id)).map((r) => r.field)).toEqual(["limit"]);

    // Filling in a skipped field drops its skip, in the same undoable edit.
    const { batchId: edit } = await updateCreditCard(db, card.id, { nickname: "Charge", last4: "7777", balanceCents: 0, creditLimitCents: 300_000, apr: 0.2, dueDay: 3 });
    expect(await skipRowsOf("card", card.id)).toHaveLength(0);
    await revertBatch(db, edit);
    expect((await skipRowsOf("card", card.id)).map((r) => r.field)).toEqual(["limit"]);

    await deleteRecord(db, "account", card.accountId, "card Charge ••7777");
  });

  it("keys a loan's skips by the loan id when deleted through its account", async () => {
    const { result: loan } = await addLoan(db, { name: "Student 1", loanType: "student", balanceCents: 100_000, rate: 0.04, monthlyPaymentCents: 10_000, dueDay: 5 });
    expect((await toAddFor("loan", loan.id)).map((i) => i.field)).toEqual(["studentLoanKind", "repaymentPlan"]);
    await setFieldSkipped(db, "loan", loan.id, "repaymentPlan", true);
    await deleteRecord(db, "account", loan.accountId, "loan Student 1");
    expect(await skipRowsOf("loan", loan.id)).toHaveLength(0);
  });

  it("leaves out steps skipped as a whole", async () => {
    const { result: card } = await addCreditCard(db, { last4: "8888", balanceCents: 0, creditLimitCents: null, apr: null });
    await setFieldSkipped(db, "card", card.id, "limit", true);
    await setStepSkipped(db, "cards", true);
    const progress = await loadSetupProgress(db);
    expect(progress.stillToAdd.filter((s) => s.step === "cards")).toEqual([]);
    expect(progress.laterCount.cards).toBe(0);
    expect(progress.skippedFields.filter((s) => s.step === "cards")).toEqual([]);
    await setStepSkipped(db, "cards", false);
    expect((await loadSetupProgress(db)).laterCount.cards).toBeGreaterThan(0);
    await deleteRecord(db, "account", card.accountId, "card ••8888");
  });
});

describe("pausing a bill", () => {
  it("takes it out of Still to add and the plan, keeps its details, and can be undone", async () => {
    const { result: bill } = await addRecurring(db, { name: "Pool pass", kind: "subscription", amountCents: null, frequency: "monthly" });
    expect((await toAddFor("recurring", bill.id)).map((i) => i.field)).toContain("amount");

    const paused = await setRecurringActive(db, bill.id, false);
    expect(await toAddFor("recurring", bill.id)).toEqual([]);
    const [row] = await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, bill.id));
    expect(row).toMatchObject({ active: false, name: "Pool pass", frequency: "monthly" });
    // Pausing again changes nothing (no extra history entry).
    expect(await setRecurringActive(db, bill.id, false)).toBeUndefined();

    await revertBatch(db, paused!.batchId);
    expect((await db.select().from(recurringExpenses).where(eq(recurringExpenses.id, bill.id)))[0].active).toBe(true);
    await deleteRecord(db, "recurring", bill.id, "Pool pass");
  });
});

describe("bills added together", () => {
  it("adds several bills as one change, so one Undo takes them all back", async () => {
    const before = (await db.select().from(recurringExpenses)).length;
    const { batchId } = await addRecurringMany(db, [
      { name: "Electric", kind: "bill", amountCents: 9_000, frequency: "monthly", nextChargeOn: "2026-12-20", category: "utilities" },
      { name: "Netflix", kind: "subscription", amountCents: 1_549, frequency: "monthly", category: "streaming" },
    ]);
    expect((await db.select().from(recurringExpenses)).length).toBe(before + 2);
    await revertBatch(db, batchId);
    expect((await db.select().from(recurringExpenses)).length).toBe(before);
  });
});
