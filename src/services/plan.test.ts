import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { accounts, appSettings, balanceSnapshots, creditCards, incomeSources, loans, recurringExpenses, retirementSettings, savingsGoals } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { today as todayFn } from "@/core/dates";
import { buildDebts } from "./debt";
import { loadOverview } from "./overview";
import { createProfile, openProfileDb } from "@/profiles";
import {
  addAccount,
  addCreditCard,
  addIncome,
  addLoan,
  addRecurring,
  addRetirementAccount,
  addSavingsGoal,
  updateAccount,
  updateCardSettings,
  updateCreditCard,
  updateIncome,
  updateLoan,
  updateRecurring,
  updateRetirementAccount,
  updateSavingsGoal,
} from "./setup";
import { addExpense } from "./expenses";
import { setBudget } from "./budgets";
import { estimateSpending, loadHsa, loadHsaSettings, loadPlan, loadPlanInput, loadPlanSettings, loadSkippedSteps, saveHsaSettings, savePlanSettings, setPromoSetAside, setStepSkipped } from "./plan";

let dir: string;
let n = 0;
async function freshDb(): Promise<DB> {
  const p = await createProfile({ name: `Plan test ${++n}` });
  return (await openProfileDb(p.id)).db;
}
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-plan-"));
  process.env.DATA_DIR = dir;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const TODAY = "2026-12-05";
const latest = async (db: DB, accountId: number) =>
  (await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, accountId))).sort((a, b) => b.id - a.id)[0].balanceCents;

describe("editing records", () => {
  it("edits income, accounts, loans, bills and goals as single undoable changes", async () => {
    const db = await freshDb();
    const inc = (await addIncome(db, { name: "Job", payFrequency: "biweekly", netPerPaycheckCents: 200_000 })).result;
    const { batchId } = await updateIncome(db, inc.id, { name: "New job", payFrequency: "semimonthly", netPerPaycheckCents: 250_000, nextPayday: "2026-12-15" });
    expect((await db.select().from(incomeSources))[0]).toMatchObject({ name: "New job", payFrequency: "semimonthly", netPerPaycheckCents: 250_000, nextPayday: "2026-12-15" });
    await revertBatch(db, batchId);
    expect((await db.select().from(incomeSources))[0]).toMatchObject({ name: "Job", netPerPaycheckCents: 200_000 });

    const acct = (await addAccount(db, { name: "TD", type: "checking", balanceCents: 100_000, asOf: "2026-12-01" })).result;
    await updateAccount(db, acct.id, { name: "TD Convenience", type: "checking", balanceCents: 100_000, minBalanceCents: 25_000, asOf: TODAY });
    expect((await db.select().from(accounts).where(eq(accounts.id, acct.id)))[0]).toMatchObject({ name: "TD Convenience", minBalanceCents: 25_000 });
    // unchanged balance: no new snapshot; changed: one more
    expect(await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, acct.id))).toHaveLength(1);
    await updateAccount(db, acct.id, { name: "TD Convenience", type: "checking", balanceCents: 90_000, minBalanceCents: 25_000, asOf: TODAY });
    expect(await latest(db, acct.id)).toBe(90_000);

    const loan = (await addLoan(db, { name: "Loan", loanType: "student", studentLoanKind: "federal", balanceCents: 500_000, rate: 0.05, monthlyPaymentCents: 10_000 })).result;
    await updateLoan(db, loan.id, { name: "Loan", loanType: "auto", studentLoanKind: "federal", pursuingPslf: true, balanceCents: 480_000, rate: 0.06, monthlyPaymentCents: 12_000, dueDay: 10 });
    const l = (await db.select().from(loans).where(eq(loans.id, loan.id)))[0];
    expect(l).toMatchObject({ loanType: "auto", rate: 0.06, studentLoanKind: null, pursuingPslf: false, dueDay: 10 });
    expect(await latest(db, l.accountId)).toBe(480_000);

    const bill = (await addRecurring(db, { name: "Phone", kind: "bill", amountCents: 5_000 })).result;
    await updateRecurring(db, bill.id, { name: "Phone", kind: "bill", amountCents: 6_000, frequency: "monthly", nextChargeOn: "2026-12-20" });
    expect((await db.select().from(recurringExpenses))[0]).toMatchObject({ amountCents: 6_000, nextChargeOn: "2026-12-20" });

    const goal = (await addSavingsGoal(db, { name: "Trip", targetCents: 100_000 })).result;
    await updateSavingsGoal(db, goal.id, { name: "Trip", targetCents: 150_000, monthlyContributionCents: 10_000 });
    expect((await db.select().from(savingsGoals))[0]).toMatchObject({ targetCents: 150_000, monthlyContributionCents: 10_000 });
  });

  it("edits a card's details and re-dates its statement only when the statement changes", async () => {
    const db = await freshDb();
    await addCreditCard(db, { nickname: "Card", last4: "1234", balanceCents: 50_000, statementBalanceCents: 40_000, creditLimitCents: 500_000, apr: 0.25, statementDay: 20, dueDay: 15, asOf: "2026-12-01" });
    const [card] = await db.select().from(creditCards);
    expect(card.statementDate).toBe("2026-11-20");
    await updateCreditCard(db, card.id, { nickname: "Renamed", last4: "1234", balanceCents: 50_000, statementBalanceCents: 40_000, creditLimitCents: 600_000, apr: 0.22, statementDay: 20, dueDay: 15, payStrategy: "minimum", asOf: "2026-12-25" });
    const after = (await db.select().from(creditCards))[0];
    expect(after).toMatchObject({ creditLimitCents: 600_000, apr: 0.22, payStrategy: "minimum", statementDate: "2026-11-20" });
    expect((await db.select().from(accounts).where(eq(accounts.id, card.accountId)))[0].name).toBe("Renamed");
    await updateCreditCard(db, card.id, { nickname: "Renamed", last4: "1234", balanceCents: 30_000, statementBalanceCents: 30_000, creditLimitCents: 600_000, apr: 0.22, statementDay: 20, dueDay: 15, asOf: "2026-12-25" });
    expect((await db.select().from(creditCards))[0].statementDate).toBe("2026-12-20");
    expect(await latest(db, card.accountId)).toBe(30_000);
  });

  it("edits a retirement account without changing its kind", async () => {
    const db = await freshDb();
    const r = (await addRetirementAccount(db, { kind: "401k", name: "401(k)", balanceCents: 100_000, matchRate: 1, matchUpToPct: 0.04 })).result;
    await updateRetirementAccount(db, r.accountId, { kind: "roth_ira", name: "Work 401(k)", balanceCents: 120_000, matchRate: 0.5, matchUpToPct: 0.06, expectedReturn: 0.075 });
    const a = (await db.select().from(accounts).where(eq(accounts.id, r.accountId)))[0];
    expect(a).toMatchObject({ name: "Work 401(k)", type: "401k" });
    expect((await db.select().from(retirementSettings))[0]).toMatchObject({ matchRate: 0.5, matchUpToPct: 0.06, expectedReturn: 0.075 });
  });

  it("refuses to edit something that's gone", async () => {
    const db = await freshDb();
    await expect(updateRecurring(db, 999, { name: "X", kind: "bill", amountCents: 1 })).rejects.toThrow(/isn't there anymore/);
  });
});

describe("plan settings and setup skips", () => {
  it("defaults, saves and undoes plan settings", async () => {
    const db = await freshDb();
    expect(await loadPlanSettings(db)).toEqual({ expectedReturn: 0.075, cushionMonths: 1, emergencyMonths: 3, savingsRate: 0.04, savingsRateFrom: null, retirementPct: 0.2, spendingMonthlyCents: null });
    const { batchId } = await savePlanSettings(db, { expectedReturn: 0.06, cushionMonths: 2, emergencyMonths: 6, spendingMonthlyCents: 80_000 });
    expect(await loadPlanSettings(db)).toMatchObject({ expectedReturn: 0.06, spendingMonthlyCents: 80_000 });
    await savePlanSettings(db, { expectedReturn: 0.07, cushionMonths: 2, emergencyMonths: 6, spendingMonthlyCents: null });
    expect((await loadPlanSettings(db)).expectedReturn).toBe(0.07);
    await revertBatch(db, batchId + 1);
    expect((await loadPlanSettings(db)).expectedReturn).toBe(0.06);
  });
  it("takes the savings rate from your savings account unless you typed one", async () => {
    const db = await freshDb();
    await addAccount(db, { name: "Rainy Day Savings", type: "savings", balanceCents: 100_000, annualRate: 0.032 });
    expect(await loadPlanSettings(db)).toMatchObject({ savingsRate: 0.032, savingsRateFrom: "Rainy Day Savings" });
    // A 4% saved by an older version was the built-in default: the account wins.
    await db.insert(appSettings).values({ key: "plan.settings", value: JSON.stringify({ expectedReturn: 0.075, cushionMonths: 1, emergencyMonths: 3, savingsRate: 0.04, spendingMonthlyCents: null }) });
    expect((await loadPlanSettings(db)).savingsRate).toBe(0.032);
    // Typed in now, even 4%, it sticks.
    await savePlanSettings(db, { expectedReturn: 0.075, cushionMonths: 1, emergencyMonths: 3, savingsRate: 0.04, spendingMonthlyCents: null });
    expect(await loadPlanSettings(db)).toMatchObject({ savingsRate: 0.04, savingsRateFrom: null });
  });
  it("remembers skipped setup steps", async () => {
    const db = await freshDb();
    await setStepSkipped(db, "loans", true);
    await setStepSkipped(db, "housing", true);
    await setStepSkipped(db, "loans", false);
    expect(await loadSkippedSteps(db)).toEqual(["housing"]);
  });
});

describe("spending estimate", () => {
  it("averages the last full months with spending, leaving out bills; else uses spending limits", async () => {
    const db = await freshDb();
    const acct = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 0 })).result;
    expect(await estimateSpending(db, [], TODAY, null)).toMatchObject({ source: "none", monthlyCents: 0 });
    await setBudget(db, { category: "groceries", monthlyLimitCents: 40_000 });
    expect(await estimateSpending(db, [], TODAY, null)).toMatchObject({ source: "limits", monthlyCents: 40_000 });
    await addExpense(db, { date: "2026-10-03", amountCents: 30_000, category: "groceries", accountId: acct.id, description: "Market" });
    await addExpense(db, { date: "2026-11-03", amountCents: 50_000, category: "groceries", accountId: acct.id, description: "Market" });
    await addExpense(db, { date: "2026-11-04", amountCents: 1_599, category: "entertainment", accountId: acct.id, description: "Netflix" });
    await addExpense(db, { date: "2026-11-05", amountCents: -5_000, category: "groceries", accountId: acct.id, description: "Refund" });
    await addExpense(db, { date: "2026-12-02", amountCents: 99_000, category: "groceries", accountId: acct.id, description: "This month" });
    const est = await estimateSpending(db, ["Netflix"], TODAY, null);
    expect(est).toMatchObject({ source: "history", monthlyCents: 40_000 });
    expect(est.detail).toBe("Your monthly average from October 2026 – November 2026, not counting bills");
    expect(await estimateSpending(db, [], TODAY, 12_300)).toMatchObject({ source: "override", monthlyCents: 12_300 });
  });
  it("puts purchases on a card paid in full on that card's later bills, not in everyday spending too", async () => {
    const db = await freshDb();
    const checking = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 300_000 })).result;
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    const card = (over: object) => addCreditCard(db, { last4: "1111", balanceCents: 50_000, statementBalanceCents: 50_000, creditLimitCents: 500_000, apr: 0.27, statementDay: 20, dueDay: 15, asOf: "2026-12-01", ...over } as Parameters<typeof addCreditCard>[1]);
    await card({ nickname: "Full", payStrategy: "statement_full" });
    await card({ nickname: "Minimum", last4: "2222", payStrategy: "minimum" });
    const id = async (name: string) => (await loadOverview(db, TODAY)).accounts.find((a) => a.name === name)!.id;
    for (const month of ["2026-10", "2026-11"]) {
      await addExpense(db, { date: `${month}-02`, amountCents: 30_000, category: "groceries", accountId: await id("Full"), description: "Market" });
      await addExpense(db, { date: `${month}-02`, amountCents: 10_000, category: "dining", accountId: await id("Minimum"), description: "Cafe" });
      await addExpense(db, { date: `${month}-02`, amountCents: 5_000, category: "other", accountId: checking.id, description: "Cash" });
    }
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.spending.monthlyCents).toBe(45_000);
    expect(input.scheduled.find((x) => x.name === "Full")).toMatchObject({ amountCents: 50_000, usualSpendingCents: 30_000 });
    expect(input.scheduled.find((x) => x.name === "Minimum")!.usualSpendingCents).toBeUndefined(); // it only adds to the balance
    const jan = (await loadPlan(db, "month", { today: TODAY })).periods[1];
    expect(jan.dues.find((d) => d.name === "Full")).toMatchObject({ amountCents: 30_000, estimated: true });
    expect(jan.fixed.find((f) => f.key === "spending")!.amountCents).toBe(15_000);
    // Your own figure keeps the same proportions.
    await savePlanSettings(db, { expectedReturn: 0.075, cushionMonths: 1, emergencyMonths: 3, spendingMonthlyCents: 90_000 });
    expect((await loadPlanInput(db, { today: TODAY })).scheduled.find((x) => x.name === "Full")!.usualSpendingCents).toBe(60_000);
  });
  it("scales a first month that starts partway in, and says so", async () => {
    const db = await freshDb();
    const acct = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 0 })).result;
    // Records start Nov 16: 15 of November's 30 days.
    await addExpense(db, { date: "2026-11-16", amountCents: 30_000, category: "groceries", accountId: acct.id, description: "Market" });
    const est = await estimateSpending(db, [], TODAY, null);
    expect(est).toMatchObject({ source: "history", monthlyCents: 60_000 });
    expect(est.detail).toBe("Your monthly average from Nov 16, 2026 on, scaled to a full month, not counting bills");
  });
});

describe("loadPlan", () => {
  it("turns a profile into a paycheck plan with dated payments", async () => {
    const db = await freshDb();
    const checking = (await addAccount(db, { name: "TD", type: "checking", balanceCents: 300_000, minBalanceCents: 25_000 })).result;
    await addAccount(db, { name: "Ally", type: "hysa", balanceCents: 200_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-11-27", netPerPaycheckCents: 200_000, grossAnnualCents: 7_000_000 });
    await addRecurring(db, { name: "Rent", kind: "bill", amountCents: 120_000, nextChargeOn: "2027-01-01", paidWithAccountId: checking.id });
    await addRecurring(db, { name: "Gym", kind: "subscription", amountCents: 4_000 }); // no date
    await addCreditCard(db, { nickname: "Visa", last4: "1111", balanceCents: 80_000, statementBalanceCents: 60_000, creditLimitCents: 500_000, apr: 0.27, statementDay: 20, dueDay: 15, payStrategy: "minimum", asOf: "2026-12-01" });
    await addLoan(db, { name: "Student loan", loanType: "student", studentLoanKind: "federal", balanceCents: 1_500_000, rate: 0.055, monthlyPaymentCents: 15_000, dueDay: 28 });
    await addRetirementAccount(db, { kind: "401k", name: "401(k)", balanceCents: 0, traditionalPct: 0.02, matchRate: 1, matchUpToPct: 0.05 });
    await addRetirementAccount(db, { kind: "roth_ira", name: "Roth IRA", balanceCents: 0 });

    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.checking).toEqual({ balanceCents: 300_000, minBalanceCents: 25_000, count: 1 });
    expect(input.match).toMatchObject({ currentPct: 0.02, targetPct: 0.05, monthlyCostCents: 17_500 });
    expect(input.roth?.rooms[0]).toMatchObject({ taxYear: 2026, roomLeftCents: 750_000 });
    expect(input.scheduled.map((s) => [s.name, s.next, s.amountCents])).toEqual([
      ["Visa", "2026-12-15", expect.any(Number)],
      ["Student loan", "2026-12-28", 15_000],
      ["Rent", "2027-01-01", 120_000],
    ]);
    expect(input.notes?.join(" ")).toMatch(/next charge date to Gym/);

    const plan = await loadPlan(db, "paycheck", { today: TODAY });
    expect(plan.periods[0].label).toBe("Paycheck on Dec 11, 2026");
    expect(plan.beforeNextPay.dues).toEqual([]);
    const kinds = plan.periods[0].steps.map((s) => s.kind);
    expect(kinds[0]).toBe("match");
    // 27% card beats 7.5%; the 5.5% student loan comes after the Roth
    expect(plan.highRateDebts.map((d) => d.name)).toEqual(["Visa"]);
    expect(plan.lowRateDebts.map((d) => d.name)).toEqual(["Student loan"]);
    const month = await loadPlan(db, "month", { today: TODAY });
    expect(month.periods[1].dues.map((d) => d.name)).toEqual(["Rent", "Visa", "Student loan"]);
  });
});

describe("0% offers", () => {
  it("a pay-in-full card on 0% ending this month must be paid off; set-aside money is saved and undoable", async () => {
    const db = await freshDb();
    await addAccount(db, { name: "TD", type: "checking", balanceCents: 300_000 });
    await addAccount(db, { name: "Ally", type: "hysa", balanceCents: 500_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    await addCreditCard(db, {
      nickname: "Zero",
      last4: "2222",
      balanceCents: 90_000,
      creditLimitCents: 300_000,
      apr: 0.2699,
      dueDay: 19,
      payStrategy: "statement_full",
      asOf: "2026-12-01",
      promotions: [{ kind: "intro_apr", endsOn: "2026-12-31", promoApr: 0 }],
    });

    const plan = await loadPlan(db, "paycheck", { today: TODAY });
    expect(plan.zeroOffers).toHaveLength(1);
    expect(plan.zeroOffers[0]).toMatchObject({ cardName: "Zero", payoffBy: "2026-12-19", urgent: true, balanceCents: 90_000 });
    expect(plan.flags[0]).toMatch(/^Zero: \$900\.00 at 0% until Dec 31, 2026\. Pay it off by Dec 19, 2026\. The card only requires \$25\.00 then/);
    expect(plan.periods[0].fixed.find((f) => f.key === "cards")?.amountCents).toBe(90_000);
    expect(plan.periods[0].dues.find((d) => d.name === "Zero")).toMatchObject({ date: "2026-12-19", amountCents: 90_000 });

    const promoId = plan.zeroOffers[0].promoId!;
    const { batchId } = await setPromoSetAside(db, promoId, 30_000);
    const after = await loadPlan(db, "paycheck", { today: TODAY });
    expect(after.zeroOffers[0].setAsideCents).toBe(30_000);
    expect(after.periods[0].dues.find((d) => d.name === "Zero")).toMatchObject({ amountCents: 90_000, fromSavingsCents: 30_000 });
    await revertBatch(db, batchId);
    expect((await loadPlan(db, "paycheck", { today: TODAY })).zeroOffers[0].setAsideCents).toBe(0);
    await expect(setPromoSetAside(db, promoId, -1)).rejects.toThrow(/\$0 or more/);
  });

  it("after a $0 statement, new charges are due after the next statement, not this cycle", async () => {
    const db = await freshDb();
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    await addCreditCard(db, { nickname: "Quiet", last4: "4444", balanceCents: 30_000, statementBalanceCents: 0, creditLimitCents: 300_000, apr: 0.25, statementDay: 28, dueDay: 22, payStrategy: "statement_full", asOf: "2026-12-01" });
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.scheduled[0]).toMatchObject({ name: "Quiet", next: "2027-01-22", amountCents: 30_000, estimated: true });
    const plan = await loadPlan(db, "paycheck", { today: TODAY });
    expect(plan.periods[0].dues.some((d) => d.name === "Quiet")).toBe(false); // Dec 11 – 23
    expect(plan.periods[0].fixed.some((f) => f.key === "cards")).toBe(false);
  });

  it("Automatic: the minimum while a 0% rate runs (no interest in it), the statement balance otherwise", async () => {
    const db = await freshDb();
    await addCreditCard(db, {
      nickname: "Slate",
      last4: "1424",
      balanceCents: 1_251_116,
      statementBalanceCents: 1_251_116,
      creditLimitCents: 2_000_000,
      apr: 0.2549,
      statementDay: 2,
      dueDay: 27,
      asOf: "2026-12-02",
      promotions: [{ kind: "intro_apr", endsOn: "2028-03-02", promoApr: 0 }],
    });
    await addCreditCard(db, { nickname: "Regular", last4: "2222", balanceCents: 40_000, statementBalanceCents: 40_000, creditLimitCents: 300_000, apr: 0.2999, statementDay: 16, dueDay: 10, asOf: "2026-12-01" });
    const input = await loadPlanInput(db, { today: TODAY });
    // 1% of $12,511.16 is more than $25, and nothing is charged at 0%.
    expect(input.scheduled.find((x) => x.name === "Slate")).toMatchObject({ amountCents: 12_511, minimumCents: 12_511 });
    expect(input.scheduled.find((x) => x.name === "Regular")).toMatchObject({ amountCents: 40_000, laterAmountCents: null });
  });

  it("an extra payment: every month, or just the next payment", async () => {
    const db = await freshDb();
    const base = { balanceCents: 40_000, statementBalanceCents: 40_000, creditLimitCents: 300_000, apr: 0, statementDay: 16, dueDay: 10, asOf: "2026-12-01", payStrategy: "minimum" as const };
    await addCreditCard(db, { ...base, nickname: "Monthly", last4: "1111", extraPaymentCents: 10_000 });
    await addCreditCard(db, { ...base, nickname: "Once", last4: "2222", extraPaymentCents: 10_000, extraRecurring: false });
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.scheduled.find((x) => x.name === "Monthly")).toMatchObject({ amountCents: 12_500, laterAmountCents: 12_500, minimumCents: 2_500 });
    expect(input.scheduled.find((x) => x.name === "Once")).toMatchObject({ amountCents: 12_500, laterAmountCents: 2_500 });
    const debts = buildDebts(await loadOverview(db), TODAY);
    expect(debts.find((d) => d.name === "Monthly")?.extraPaymentCents).toBe(10_000);
    expect(debts.find((d) => d.name === "Once")?.extraPaymentCents).toBe(0);
    const once = (await db.select().from(creditCards)).find((c) => c.last4 === "2222")!;
    expect(once.extraPaymentUntil! >= todayFn()).toBe(true);
  });

  it("a one-time extra: dated from today for a card entered 'as of' earlier, and a new date when re-entered after it passed", async () => {
    const db = await freshDb();
    const { result: card } = await addCreditCard(db, {
      nickname: "Old",
      last4: "4444",
      balanceCents: 40_000,
      creditLimitCents: 300_000,
      apr: 0.2,
      dueDay: 10,
      asOf: "2026-01-15",
      payStrategy: "minimum",
      extraPaymentCents: 5_000,
      extraRecurring: false,
    });
    let row = (await db.select().from(creditCards).where(eq(creditCards.id, card.id)))[0];
    expect(row.extraPaymentUntil! >= todayFn()).toBe(true);
    // That payment has passed; entering the same amount again is a new one-time extra.
    await db.update(creditCards).set({ extraPaymentUntil: "2026-01-10" }).where(eq(creditCards.id, card.id));
    await updateCardSettings(db, { cardId: card.id, dueDay: 10, payStrategy: "minimum", extraPaymentCents: 5_000, extraRecurring: false });
    row = (await db.select().from(creditCards).where(eq(creditCards.id, card.id)))[0];
    expect(row.extraPaymentUntil! >= todayFn()).toBe(true);
  });

  it("Automatic with part of a card at 0%: the regular part in full + the 0% part's share; only the 0% part is debt", async () => {
    const db = await freshDb();
    await addCreditCard(db, {
      nickname: "Mixed",
      last4: "5050",
      balanceCents: 500_000,
      statementBalanceCents: 500_000,
      creditLimitCents: 1_000_000,
      apr: 0.25,
      statementDay: 15,
      dueDay: 10,
      asOf: "2026-11-15",
      promotions: [{ kind: "deferred_interest", endsOn: "2027-05-10", balanceCents: 20_000, promoApr: 0, retroApr: 0.25, originalAmountCents: 20_000 }],
    });
    const input = await loadPlanInput(db, { today: TODAY });
    // $4,800 regular + $200 over 6 payments ($33.34)
    expect(input.scheduled[0]).toMatchObject({ name: "Mixed", amountCents: 483_334, laterAmountCents: 3_334 });
    const debts = buildDebts(await loadOverview(db, TODAY), TODAY);
    expect(debts.map((d) => d.name)).toEqual(["Mixed – deferred-interest financing"]);
    expect(debts[0].minPaymentCents).toBeGreaterThanOrEqual(3_334);
  });

  it("a monthly extra on a pay-in-full card still goes out in later months, and never more than is owed", async () => {
    const db = await freshDb();
    await addCreditCard(db, { nickname: "Full", last4: "6060", balanceCents: 45_000, creditLimitCents: 300_000, apr: 0.25, dueDay: 20, payStrategy: "statement_full", extraPaymentCents: 5_000, asOf: "2026-12-01" });
    await addCreditCard(db, { nickname: "Tiny", last4: "7070", balanceCents: 3_000, creditLimitCents: 300_000, apr: 0.25, dueDay: 20, payStrategy: "minimum", extraPaymentCents: 5_000, asOf: "2026-12-01" });
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.scheduled.find((x) => x.name === "Full")).toMatchObject({ amountCents: 45_000, laterAmountCents: null, laterExtraCents: 5_000 });
    expect(input.scheduled.find((x) => x.name === "Tiny")).toMatchObject({ amountCents: 3_000, laterAmountCents: 3_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    const plan = await loadPlan(db, "month", { today: TODAY });
    const later = plan.periods.flatMap((p) => p.dues).filter((d) => d.name === "Full" && d.date > "2026-12-20");
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((d) => d.amountCents === 5_000)).toBe(true);
  });

  it("with no statement entered, a pay-in-full card shows about its current balance", async () => {
    const db = await freshDb();
    await addCreditCard(db, { nickname: "Full", last4: "3333", balanceCents: 45_000, creditLimitCents: 300_000, apr: 0.25, dueDay: 20, payStrategy: "statement_full", asOf: "2026-12-01" });
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.scheduled[0]).toMatchObject({ name: "Full", amountCents: 45_000, estimated: true, laterAmountCents: null });
  });
});

describe("0% balances that can't all be paid off", () => {
  it("a pay-in-full card keeps a minimum due on what's left after the payoff", async () => {
    const db = await freshDb();
    await addAccount(db, { name: "TD", type: "checking", balanceCents: 100_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    await addRecurring(db, { name: "Rent", kind: "bill", amountCents: 300_000, frequency: "monthly", nextChargeOn: "2026-12-28" });
    await addCreditCard(db, { nickname: "Zero", last4: "5555", balanceCents: 900_000, creditLimitCents: 1_000_000, apr: 0.25, dueDay: 15, payStrategy: "statement_full", asOf: "2026-12-01", promotions: [{ kind: "intro_apr", endsOn: "2027-02-28", promoApr: 0 }] });
    const plan = await loadPlan(db, "month", { today: TODAY });
    expect(plan.zeroOffers[0].shortCents).toBeGreaterThan(0);
    const march = plan.periods.flatMap((p) => p.dues).find((d) => d.name === "Zero" && d.date === "2027-03-15")!;
    expect(march.amountCents).toBeGreaterThan(0);
  });
});

describe("a paid-in-full card at $0", () => {
  it("its next bill counts what you'll buy before the statement closes, and that isn't in everyday spending too", async () => {
    const db = await freshDb();
    await addAccount(db, { name: "TD", type: "checking", balanceCents: 300_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000 });
    await addCreditCard(db, { nickname: "Full", last4: "7777", balanceCents: 0, creditLimitCents: 500_000, apr: 0.25, statementDay: 8, dueDay: 31, payStrategy: "statement_full", asOf: "2026-12-01" });
    const full = (await loadOverview(db, TODAY)).accounts.find((a) => a.name === "Full")!.id;
    await addRecurring(db, { name: "Music", kind: "subscription", amountCents: 1_000, frequency: "monthly", paidWithAccountId: full });
    for (const month of ["2026-10", "2026-11"]) await addExpense(db, { date: `${month}-02`, amountCents: 60_000, category: "groceries", accountId: full, description: "Market" });
    const first = (await loadPlanInput(db, { today: TODAY })).scheduled.find((x) => x.name === "Full")!;
    expect(first.untilCloseCents).toBeGreaterThan(0); // Dec 5 to the Dec 8 close, due Dec 31
    const due = (await loadPlan(db, "month", { today: TODAY })).periods.flatMap((p) => p.dues).find((d) => d.name === "Full")!;
    expect(due.amountCents).toBe(1_000 + first.untilCloseCents!);
    expect(due.detail).not.toContain("Everyday spending");
  });
});

describe("setup progress", () => {
  it("counts a step done when something is added or it's skipped", async () => {
    const { loadSetupProgress } = await import("./setup-progress");
    const db = await freshDb();
    expect(await loadSetupProgress(db)).toMatchObject({ doneCount: 0, totalCount: 8, complete: false, nextStep: "accounts" });
    await addAccount(db, { name: "Checking", type: "checking", balanceCents: 0 });
    await setStepSkipped(db, "income", true);
    expect(await loadSetupProgress(db)).toMatchObject({ doneCount: 2, nextStep: "housing", skipped: ["income"] });
    // Savings goals are their own step, last: a goal doesn't count toward the accounts step.
    for (const step of ["housing", "cards", "loans", "retirement", "recurring"]) await setStepSkipped(db, step, true);
    expect(await loadSetupProgress(db)).toMatchObject({ doneCount: 7, nextStep: "goals", complete: false });
    await addSavingsGoal(db, { name: "Vacation", targetCents: 300_000 });
    expect(await loadSetupProgress(db)).toMatchObject({ doneCount: 8, nextStep: null, complete: true, counts: { accounts: 1, goals: 1 } });
  });

  it("quick setup counts only its own steps; retirement and goals wait for later", async () => {
    const { loadSetupProgress } = await import("./setup-progress");
    const { saveSetupMode, loadSetupMode } = await import("./plan");
    const db = await freshDb();
    expect(await loadSetupMode(db)).toBe("full");
    await saveSetupMode(db, "quick");
    expect(await loadSetupMode(db)).toBe("quick");
    expect(await loadSetupProgress(db)).toMatchObject({ quick: true, totalCount: 6, doneCount: 0, nextStep: "accounts", later: ["retirement", "goals"] });
    await addAccount(db, { name: "Checking", type: "checking", balanceCents: 0 });
    for (const step of ["income", "housing", "cards", "loans", "recurring"]) await setStepSkipped(db, step, true);
    expect(await loadSetupProgress(db)).toMatchObject({ doneCount: 6, complete: true, nextStep: null, later: ["retirement", "goals"] });
    await addSavingsGoal(db, { name: "Trip", targetCents: null });
    expect((await loadSetupProgress(db)).later).toEqual(["retirement"]);
  });
});

describe("paycheck timing", () => {
  it("saves a start date and holiday rule, lists upcoming paychecks, and sets/removes one-time amounts", async () => {
    const { upcomingPaychecks, setPaycheckAdjustment, removePaycheckAdjustment } = await import("./plan");
    const db = await freshDb();
    const inc = (
      await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000, startDate: "2026-11-30", payLagDays: 7 })
    ).result;
    expect(inc).toMatchObject({ startDate: "2026-11-30", paydayShift: "before" });
    let checks = await upcomingPaychecks(db, inc.id, TODAY, 3);
    expect(checks.map((c) => [c.date, c.amountCents])).toEqual([
      ["2026-12-11", 100_000],
      ["2026-12-24", 200_000],
      ["2027-01-08", 200_000],
    ]);
    const { batchId } = await setPaycheckAdjustment(db, { incomeSourceId: inc.id, payDate: "2026-12-25", netCents: 250_000, note: "holiday bonus" });
    checks = await upcomingPaychecks(db, inc.id, TODAY, 3);
    expect(checks[1]).toMatchObject({ date: "2026-12-24", amountCents: 250_000, note: "holiday bonus; moved from Dec 25 (holiday)" });
    // Setting the same payday again replaces it.
    await setPaycheckAdjustment(db, { incomeSourceId: inc.id, payDate: "2026-12-25", netCents: 240_000 });
    checks = await upcomingPaychecks(db, inc.id, TODAY, 3);
    expect(checks[1].amountCents).toBe(240_000);
    await removePaycheckAdjustment(db, checks[1].adjustmentId!);
    expect((await upcomingPaychecks(db, inc.id, TODAY, 3))[1].amountCents).toBe(200_000);
    await revertBatch(db, batchId);

    await updateIncome(db, inc.id, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 200_000, paydayShift: "after" });
    checks = await upcomingPaychecks(db, inc.id, TODAY, 2);
    expect(checks.map((c) => [c.date, c.amountCents])).toEqual([
      ["2026-12-11", 200_000],
      ["2026-12-28", 200_000],
    ]);
  });
});

describe("retirement share and HSA", () => {
  it("caps more 401(k) at 20% of gross with the Roth IRA counted, and fills an HSA only once there is one", async () => {
    const db = await freshDb();
    await addAccount(db, { name: "TD", type: "checking", balanceCents: 300_000 });
    await addIncome(db, { name: "Job", payFrequency: "biweekly", nextPayday: "2026-12-11", netPerPaycheckCents: 228_100, grossAnnualCents: 7_500_000 });
    await addRetirementAccount(db, { kind: "401k", name: "401(k)", balanceCents: 0, traditionalPct: 0 });
    await addRetirementAccount(db, { kind: "roth_ira", name: "Roth IRA", balanceCents: 0 });

    // 20% of $75,000 = $15,000, less the $7,500 Roth IRA = $7,500 a year more in the 401(k)
    const input = await loadPlanInput(db, { today: TODAY });
    expect(input.k401).toMatchObject({ extraMonthlyRoomCents: 62_500, cappedAtPct: 0.2 });
    expect(input.hsa).toBeNull();

    await savePlanSettings(db, { ...(await loadPlanSettings(db)), retirementPct: 0.5 });
    const roomy = await loadPlanInput(db, { today: TODAY });
    expect(roomy.k401!.cappedAtPct).toBeUndefined(); // the 401(k) limit is reached first

    await addAccount(db, { name: "HSA", type: "hsa", balanceCents: 0 });
    await saveHsaSettings(db, { coverage: "family", contributed: { "2026": 100_000 } });
    expect((await loadPlanInput(db, { today: TODAY })).hsa).toMatchObject({ accountName: "HSA", rooms: [{ taxYear: 2026, deadline: "2027-04-15", roomLeftCents: 775_000 }], yearlyLimits: { 2026: 875_000 } });
    // from 55: $1,000 more room
    expect((await loadPlanInput(db, { today: TODAY, birthYear: 1970 })).hsa!.rooms[0].roomLeftCents).toBe(875_000);
    // in January, 2026 stays open until Apr 15 next to 2027
    const jan = await loadHsa(db, "2027-02-01");
    expect(jan!.years.map((y) => [y.taxYear, y.contributedCents])).toEqual([
      [2026, 100_000],
      [2027, 0],
    ]);
    expect((await loadHsaSettings(db)).contributed).toEqual({ "2026": 100_000 });
  });
});
