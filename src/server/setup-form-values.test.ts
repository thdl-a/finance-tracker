/**
 * Every setup record, fully filled in, survives "current values → form → parser → save" unchanged.
 * The wizard saves one screen at a time on top of these values, so a field missing from
 * setup-form-values would be wiped by the next save. These tests catch that.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { accounts, cardProducts, creditCards, housing, incomeSources, loans, recurringExpenses, retirementSettings, savingsGoals } from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { loadOverview } from "@/services/overview";
import { loadHousing, saveHousing } from "@/services/housing";
import {
  addAccount,
  addCreditCard,
  addIncome,
  addLoan,
  addRecurring,
  addRetirementAccount,
  addSavingsGoal,
  updateAccount,
  updateCreditCard,
  updateIncome,
  updateLoan,
  updateRecurring,
  updateRetirementAccount,
  updateSavingsGoal,
} from "@/services/setup";
import { accountFromForm, cardFromForm, goalFromForm, housingFromForm, incomeFromForm, loanFromForm, recurringFromForm, retirementFromForm } from "./setup-forms";
import { accountValues, cardValues, goalValues, housingValues, incomeValues, loanValues, recurringValues, retirementValues, toFormData } from "./setup-form-values";

const TODAY = "2026-12-07";
let dir: string;
let db: DB;
let checkingId: number;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-formvalues-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Form values" })).id)).db;
  checkingId = (await addAccount(db, { name: "Checking", type: "checking", balanceCents: 100_000, minBalanceCents: 25_000, institution: "TD", asOf: TODAY })).result.id;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** A row without the columns a save legitimately touches (none should change here). */
const row = async <T>(q: Promise<T[]>) => (await q)[0];

describe("setup form values round-trip", () => {
  it("bank account", async () => {
    const { result: a } = await addAccount(db, { name: "Ally", type: "hysa", balanceCents: 512_345, annualRate: 0.0425, institution: "Ally", asOf: TODAY });
    const before = await row(db.select().from(accounts).where(eq(accounts.id, a.id)));
    const rec = (await loadOverview(db, TODAY)).bankAccounts.find((x) => x.id === a.id)!;
    await updateAccount(db, a.id, accountFromForm(toFormData(accountValues(rec))));
    expect(await row(db.select().from(accounts).where(eq(accounts.id, a.id)))).toEqual(before);
    // A checking account's minimum balance too.
    const checking = (await loadOverview(db, TODAY)).bankAccounts.find((x) => x.id === checkingId)!;
    const cBefore = await row(db.select().from(accounts).where(eq(accounts.id, checkingId)));
    await updateAccount(db, checkingId, accountFromForm(toFormData(accountValues(checking))));
    expect(await row(db.select().from(accounts).where(eq(accounts.id, checkingId)))).toEqual(cBefore);
  });

  it("income", async () => {
    const { result: i } = await addIncome(db, {
      name: "Acme",
      kind: "hourly",
      grossAnnualCents: 7_500_000,
      payFrequency: "semimonthly",
      nextPayday: "2026-12-15",
      payLagDays: 7,
      netPerPaycheckCents: 210_050,
      pretax401kCents: 15_000,
      roth401kCents: 5_000,
      healthCents: 8_000,
      hsaFsaCents: 3_000,
      taxesCents: 60_000,
      otherDeductionsCents: 1_000,
      depositAccountId: checkingId,
      deposit2AccountId: (await addAccount(db, { name: "Split HYSA", type: "hysa", balanceCents: 0, asOf: TODAY })).result.id,
      deposit2Pct: 0.125,
      deposit3AccountId: (await addAccount(db, { name: "Split savings", type: "savings", balanceCents: 0, asOf: TODAY })).result.id,
      deposit3AmountCents: 10_050,
      startDate: "2026-11-01",
      paydayShift: "after",
      irregular: true,
    });
    const before = await row(db.select().from(incomeSources).where(eq(incomeSources.id, i.id)));
    const rec = (await loadOverview(db, TODAY)).income.find((x) => x.id === i.id)!;
    await updateIncome(db, i.id, incomeFromForm(toFormData(incomeValues(rec))));
    expect(await row(db.select().from(incomeSources).where(eq(incomeSources.id, i.id)))).toEqual(before);
  });

  it("credit card (with a catalog card and a nickname)", async () => {
    const [product] = await db.select().from(cardProducts).limit(1);
    const { result: c } = await addCreditCard(db, {
      cardProductId: product.id,
      nickname: "Groceries card",
      last4: "4321",
      balanceCents: 123_456,
      statementBalanceCents: 100_000,
      statementFeesCents: 3_900,
      payStrategy: "minimum",
      extraPaymentCents: 5_000,
      extraRecurring: true,
      creditLimitCents: 800_000,
      apr: 0.2724,
      statementDay: 3,
      dueDay: 28,
      autopay: true,
      openedOn: "2019-04-02",
      annualFeeMonth: 4,
      annualFeeCents: 9_500,
      asOf: TODAY,
    });
    const card = () => row(db.select().from(creditCards).where(eq(creditCards.id, c.id)));
    const account = () => row(db.select().from(accounts).where(eq(accounts.id, c.accountId)));
    const [before, beforeAccount] = [await card(), await account()];
    const rec = (await loadOverview(db, TODAY)).cards.find((x) => x.id === c.id)!;
    await updateCreditCard(db, c.id, { ...cardFromForm(toFormData(cardValues(rec, TODAY))), asOf: TODAY });
    expect(await card()).toEqual(before);
    expect(await account()).toEqual(beforeAccount);
  });

  it("credit card added later: empty APR and limit stay empty", async () => {
    const { result: c } = await addCreditCard(db, { last4: "0001", balanceCents: 5_000, creditLimitCents: null, apr: null, asOf: TODAY });
    const before = await row(db.select().from(creditCards).where(eq(creditCards.id, c.id)));
    const rec = (await loadOverview(db, TODAY)).cards.find((x) => x.id === c.id)!;
    await updateCreditCard(db, c.id, { ...cardFromForm(toFormData(cardValues(rec, TODAY))), asOf: TODAY });
    expect(await row(db.select().from(creditCards).where(eq(creditCards.id, c.id)))).toEqual(before);
    expect(before).toMatchObject({ apr: null, creditLimitCents: null });
  });

  it("student loan", async () => {
    const { result: l } = await addLoan(db, {
      name: "Nelnet 1",
      institution: "Nelnet",
      loanType: "student",
      balanceCents: 1_234_500,
      rate: 0.0505,
      monthlyPaymentCents: 15_000,
      extraPaymentCents: 2_500,
      dueDay: 12,
      termMonths: 96,
      rateType: "fixed",
      studentLoanKind: "federal",
      repaymentPlan: "standard",
      pursuingPslf: true,
      federalLoanType: "direct_unsubsidized",
      asOf: TODAY,
    });
    const loan = () => row(db.select().from(loans).where(eq(loans.id, l.id)));
    const account = () => row(db.select().from(accounts).where(eq(accounts.id, l.accountId)));
    const [before, beforeAccount] = [await loan(), await account()];
    const rec = (await loadOverview(db, TODAY)).loans.find((x) => x.id === l.id)!;
    await updateLoan(db, l.id, { ...loanFromForm(toFormData(loanValues(rec))), asOf: TODAY });
    expect(await loan()).toEqual(before);
    expect(await account()).toEqual(beforeAccount);
  });

  it("401(k) with vesting", async () => {
    const { result: r } = await addRetirementAccount(db, {
      kind: "401k",
      name: "Empower 401(k)",
      institution: "Empower",
      balanceCents: 2_500_000,
      traditionalPct: 0.06,
      rothPct: 0.02,
      matchRate: 0.5,
      matchUpToPct: 0.06,
      expectedReturn: 0.065,
      vestingSchedule: "graded",
      vestingYears: 5,
      vestingStartDate: "2024-01-15",
      employerBalanceCents: 300_000,
      vestedPct: 0.4,
      asOf: TODAY,
    });
    const settings = () => row(db.select().from(retirementSettings).where(eq(retirementSettings.accountId, r.accountId)));
    const account = () => row(db.select().from(accounts).where(eq(accounts.id, r.accountId)));
    const [before, beforeAccount] = [await settings(), await account()];
    const rec = (await loadOverview(db, TODAY)).retirement.find((x) => x.accountId === r.accountId)!;
    await updateRetirementAccount(db, r.accountId, { ...retirementFromForm(toFormData(retirementValues(rec))), asOf: TODAY });
    expect(await settings()).toEqual(before);
    expect(await account()).toEqual(beforeAccount);
  });

  it("Roth IRA with a goal", async () => {
    const { result: r } = await addRetirementAccount(db, {
      kind: "roth_ira",
      name: "Schwab Roth",
      institution: "Schwab",
      balanceCents: 900_000,
      annualContributionCents: 700_000,
      goalCents: 10_000_000,
      goalDate: "2050-01-01",
      expectedReturn: 0.07,
      asOf: TODAY,
    });
    const settings = () => row(db.select().from(retirementSettings).where(eq(retirementSettings.accountId, r.accountId)));
    const before = await settings();
    const rec = (await loadOverview(db, TODAY)).retirement.find((x) => x.accountId === r.accountId)!;
    await updateRetirementAccount(db, r.accountId, { ...retirementFromForm(toFormData(retirementValues(rec))), asOf: TODAY });
    expect(await settings()).toEqual(before);
  });

  it("bill (and one with its amount added later)", async () => {
    for (const amountCents of [12_99, null]) {
      const { result: b } = await addRecurring(db, {
        name: `Streaming ${amountCents}`,
        kind: "subscription",
        amountCents,
        currency: "CAD",
        frequency: "annual",
        nextChargeOn: "2027-03-01",
        paidWithAccountId: checkingId,
        category: "entertainment",
      });
      const before = await row(db.select().from(recurringExpenses).where(eq(recurringExpenses.id, b.id)));
      const rec = (await loadOverview(db, TODAY)).recurring.find((x) => x.id === b.id)!;
      await updateRecurring(db, b.id, recurringFromForm(toFormData(recurringValues(rec))));
      expect(await row(db.select().from(recurringExpenses).where(eq(recurringExpenses.id, b.id)))).toEqual(before);
    }
  });

  it("goal", async () => {
    const { result: g } = await addSavingsGoal(db, { name: "Trip", targetCents: 300_000, targetDate: "2027-08-01", linkedAccountId: checkingId, monthlyContributionCents: 25_000 });
    const before = await row(db.select().from(savingsGoals).where(eq(savingsGoals.id, g.id)));
    const rec = (await loadOverview(db, TODAY)).goals.find((x) => x.id === g.id)!;
    await updateSavingsGoal(db, g.id, goalFromForm(toFormData(goalValues(rec))));
    expect(await row(db.select().from(savingsGoals).where(eq(savingsGoals.id, g.id)))).toEqual(before);
  });

  it("housing: rent, then own with a mortgage and home value", async () => {
    await saveHousing(db, { mode: "rent", monthlyRentCents: 180_000, rentersInsuranceMonthlyCents: 1_500, leaseEndsOn: "2027-06-30", paidWithAccountId: checkingId });
    const rentBefore = await row(db.select().from(housing));
    let h = (await loadHousing(db))!;
    await saveHousing(db, housingFromForm(toFormData(housingValues(h.row))));
    expect(await row(db.select().from(housing))).toEqual(rentBefore);

    await saveHousing(db, {
      mode: "own",
      newMortgage: { name: "Mortgage", balanceCents: 30_000_000, rate: 0.065, monthlyPaymentCents: 190_000, termMonths: 360 },
      escrowMonthlyCents: 45_000,
      hoaMonthlyCents: 20_000,
      homeValueCents: 40_000_000,
      paidWithAccountId: checkingId,
    });
    const ownBefore = await row(db.select().from(housing));
    const loansBefore = await db.select().from(loans);
    h = (await loadHousing(db))!;
    const home = (await loadOverview(db, TODAY)).accounts.find((a) => a.id === h.row.homeValueAccountId)!;
    await saveHousing(db, housingFromForm(toFormData(housingValues(h.row, home.balanceCents))));
    expect(await row(db.select().from(housing))).toEqual(ownBefore);
    expect(await db.select().from(loans)).toEqual(loansBefore); // no second mortgage
  });
});

describe("a bill from a short form", () => {
  const fd = (o: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(o)) f.set(k, v);
    return f;
  };

  it("guesses type and category from the name when they aren't asked", () => {
    expect(recurringFromForm(fd({ name: "Netflix", amount: "15.49" }))).toMatchObject({ kind: "subscription", category: "streaming" });
    expect(recurringFromForm(fd({ name: "Verizon phone", amount: "60" }))).toMatchObject({ kind: "bill", category: "phone" });
    expect(recurringFromForm(fd({ name: "Car insurance", amount: "120" }))).toMatchObject({ kind: "bill", category: "insurance" });
    expect(recurringFromForm(fd({ name: "Maxwell tutoring", amount: "80" }))).toMatchObject({ kind: "bill", category: "other" });
    // What's picked wins.
    expect(recurringFromForm(fd({ name: "Netflix", kind: "bill", category: "entertainment" }))).toMatchObject({ kind: "bill", category: "entertainment" });
  });

  it("turns a day of the month into the next charge date", () => {
    expect(recurringFromForm(fd({ name: "Electric", day: "20" }), "2026-12-07").nextChargeOn).toBe("2026-12-20");
    expect(recurringFromForm(fd({ name: "Electric", day: "3" }), "2026-12-07").nextChargeOn).toBe("2027-01-03");
    expect(recurringFromForm(fd({ name: "Electric", day: "31" }), "2027-02-10").nextChargeOn).toBe("2027-02-28");
    expect(recurringFromForm(fd({ name: "Electric", day: "40" }), "2026-12-07").nextChargeOn).toBeNull();
    expect(recurringFromForm(fd({ name: "Car registration", nextChargeOn: "2027-05-01" }), "2026-12-07").nextChargeOn).toBe("2027-05-01");
  });
});
