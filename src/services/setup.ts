/**
 * Write services for setup and day-to-day edits. Every function validates its input with zod and
 * writes through `recordChanges`, so each user action is one undoable history entry.
 */
import { ensureActivationReminders } from "@/catalog/rotating";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import {
  accounts,
  balanceSnapshots,
  cardProducts,
  cardPromotions,
  creditCards,
  FEDERAL_LOAN_TYPES,
  FREQUENCIES,
  PAY_STRATEGIES,
  incomeSources,
  LOAN_TYPES,
  loans,
  recurringExpenses,
  retirementSettings,
  iraContributions,
  savingsGoals,
  VESTING_SCHEDULES,
} from "@/db/schema";
import { addDays, today, type ISODate } from "@/core/dates";
import type { Recorder } from "@/db/history";
import { nextDueDate, statementCloseDate } from "@/core/statements";

const cents = z.number().int();
const nonNeg = cents.min(0);
const rate = z.number().min(0).max(1);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const day = z.number().int().min(1).max(31);
const name = z.string().trim().min(1).max(80);
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);

// ---------------------------------------------------------------- income

export const IncomeInput = z.object({
  name,
  kind: z.enum(["salary", "hourly", "bonus", "side", "other"]).default("salary"),
  grossAnnualCents: opt(nonNeg),
  payFrequency: z.enum(FREQUENCIES),
  nextPayday: opt(isoDate),
  payLagDays: opt(z.number().int().min(0).max(31)),
  netPerPaycheckCents: nonNeg,
  pretax401kCents: opt(nonNeg),
  roth401kCents: opt(nonNeg),
  healthCents: opt(nonNeg),
  hsaFsaCents: opt(nonNeg),
  taxesCents: opt(nonNeg),
  otherDeductionsCents: opt(nonNeg),
  depositAccountId: opt(z.number().int()),
  startDate: opt(isoDate),
  paydayShift: z.enum(["before", "after", "none"]).default("before"),
  irregular: z.boolean().default(false),
});
export type IncomeInput = z.input<typeof IncomeInput>;

export async function addIncome(db: DB, input: IncomeInput) {
  const v = IncomeInput.parse(input);
  return recordChanges(db, `Added income: ${v.name}`, (rec) => rec.insert(incomeSources, v));
}

// ---------------------------------------------------------------- bank & investment accounts

export const BANK_TYPES = ["checking", "savings", "hysa", "brokerage", "hsa", "asset"] as const;

export const AccountInput = z.object({
  name,
  type: z.enum(BANK_TYPES),
  institution: opt(z.string().trim().max(80)),
  balanceCents: cents,
  asOf: isoDate.default(() => today()),
  annualRate: opt(rate),
  /** Balance the bank requires to avoid a monthly fee. */
  minBalanceCents: opt(nonNeg),
});
export type AccountInput = z.input<typeof AccountInput>;

export async function addAccount(db: DB, input: AccountInput) {
  const v = AccountInput.parse(input);
  return recordChanges(db, `Added account: ${v.name}`, async (rec) => {
    const a = await rec.insert(accounts, { name: v.name, type: v.type, institution: v.institution, annualRate: v.annualRate, minBalanceCents: v.minBalanceCents });
    await rec.insert(balanceSnapshots, { accountId: a.id, asOf: v.asOf, balanceCents: v.balanceCents });
    return a;
  });
}

// ---------------------------------------------------------------- credit cards

export const PromotionInput = z
  .object({
    kind: z.enum(["intro_apr", "balance_transfer", "deferred_interest", "signup_bonus"]),
    endsOn: isoDate,
    promoApr: opt(rate),
    spendTargetCents: opt(nonNeg),
    spendProgressCents: opt(nonNeg),
    bonusValueCents: opt(nonNeg),
    description: opt(z.string().max(200)),
    /** Portion of the card balance on this promo (balance transfer / financed purchase). */
    balanceCents: opt(nonNeg),
    feeCents: opt(nonNeg),
    originalAmountCents: opt(nonNeg),
    purchasedOn: opt(isoDate),
    retroApr: opt(rate),
  })
  .refine((p) => p.kind !== "deferred_interest" || (p.balanceCents != null && p.retroApr != null), {
    message: "Deferred-interest financing needs the amount owed and the APR that would be charged back.",
  });

export const CardInput = z.object({
  cardProductId: opt(z.number().int()),
  nickname: opt(z.string().trim().max(80)),
  last4: z.string().regex(/^\d{4}$/, "Last 4 must be 4 digits"),
  balanceCents: cents,
  statementBalanceCents: opt(cents),
  statementFeesCents: opt(nonNeg),
  payStrategy: z.enum(PAY_STRATEGIES).default("auto"),
  /** Paid on top of the usual payment; every month, or just the next payment. */
  extraPaymentCents: opt(nonNeg),
  extraRecurring: z.boolean().default(true),
  asOf: isoDate.default(() => today()),
  creditLimitCents: nonNeg,
  apr: rate,
  statementDay: opt(day),
  dueDay: opt(day),
  minPaymentCents: opt(nonNeg),
  autopay: z.boolean().default(false),
  openedOn: opt(isoDate),
  annualFeeMonth: opt(z.number().int().min(1).max(12)),
  annualFeeCents: opt(nonNeg),
  promotions: z.array(PromotionInput).default([]),
});
export type CardInput = z.input<typeof CardInput>;

export async function addCreditCard(db: DB, input: CardInput) {
  const v = CardInput.parse(input);
  const product = v.cardProductId
    ? (await db.select().from(cardProducts).where(eq(cardProducts.id, v.cardProductId)))[0]
    : undefined;
  if (v.cardProductId && !product) throw new Error("Unknown card product");
  const display = v.nickname || product?.name || "Credit card";
  const res = await recordChanges(db, `Added card: ${display} ••${v.last4}`, async (rec) => {
    const a = await rec.insert(accounts, {
      name: display,
      type: "credit_card",
      institution: product?.issuer ?? null,
      isLiability: true,
      annualRate: v.apr,
    });
    const card = await rec.insert(creditCards, {
      accountId: a.id,
      cardProductId: product?.id ?? null,
      last4: v.last4,
      creditLimitCents: v.creditLimitCents,
      apr: v.apr,
      statementDay: v.statementDay,
      dueDay: v.dueDay,
      minPaymentCents: v.minPaymentCents,
      autopay: v.autopay,
      openedOn: v.openedOn,
      annualFeeMonth: v.annualFeeMonth,
      annualFeeCents: v.annualFeeCents,
      statementBalanceCents: v.statementBalanceCents,
      statementDate: v.statementBalanceCents == null ? null : statementCloseDate(v.asOf, v.statementDay),
      statementFeesCents: v.statementFeesCents,
      payStrategy: v.payStrategy,
      ...extraPaymentFields(v, { ...v, statementDate: v.statementBalanceCents == null ? null : statementCloseDate(v.asOf, v.statementDay) }, v.asOf),
    });
    await rec.insert(balanceSnapshots, {
      accountId: a.id,
      asOf: v.asOf,
      balanceCents: v.balanceCents,
      statementBalanceCents: v.statementBalanceCents,
    });
    for (const p of v.promotions) await rec.insert(cardPromotions, { creditCardId: card.id, ...p });
    return card;
  });
  await ensureActivationReminders(db); // reminders for quarters already entered for this product
  return res;
}

/**
 * The extra payment as stored: a one-time extra is pinned to the due date it's for (kept when the
 * amount hasn't changed, so editing something else doesn't push it to a later month).
 */
function extraPaymentFields(
  v: { extraPaymentCents?: number | null; extraRecurring: boolean },
  card: Parameters<typeof nextDueDate>[0],
  asOf: ISODate,
  prev?: { extraPaymentCents: number | null; extraPaymentUntil: ISODate | null },
): { extraPaymentCents: number | null; extraPaymentUntil: ISODate | null } {
  const extra = v.extraPaymentCents && v.extraPaymentCents > 0 ? v.extraPaymentCents : null;
  if (extra == null || v.extraRecurring) return { extraPaymentCents: extra, extraPaymentUntil: null };
  // From today at the earliest: a card entered "as of" an earlier date still pays its next bill from now on.
  const from = asOf > today() ? asOf : today();
  // Still waiting on the payment it was set for: keep that date. Once that's passed, entering it again is a new one.
  if (prev?.extraPaymentUntil && prev.extraPaymentCents === extra && prev.extraPaymentUntil >= from) {
    return { extraPaymentCents: extra, extraPaymentUntil: prev.extraPaymentUntil };
  }
  // Without a due day, the next payment is within a month.
  return { extraPaymentCents: extra, extraPaymentUntil: nextDueDate(card, from) ?? addDays(from, 31) };
}

export const CardSettingsInput = z.object({
  cardId: z.number().int(),
  statementDay: opt(day),
  dueDay: opt(day),
  payStrategy: z.enum(PAY_STRATEGIES).default("auto"),
  extraPaymentCents: opt(nonNeg),
  extraRecurring: z.boolean().default(true),
  statementFeesCents: opt(nonNeg),
  autopay: z.boolean().default(false),
});
export type CardSettingsInput = z.input<typeof CardSettingsInput>;

/** Change how a card is paid and when its statement closes / is due. */
export async function updateCardSettings(db: DB, input: CardSettingsInput) {
  const { cardId, extraPaymentCents, extraRecurring, ...v } = CardSettingsInput.parse(input);
  const [card] = await db.select().from(creditCards).where(eq(creditCards.id, cardId));
  if (!card) throw new Error("Card not found.");
  const [acct] = await db.select().from(accounts).where(eq(accounts.id, card.accountId));
  return recordChanges(db, `Updated card settings: ${acct?.name ?? "card"} ••${card.last4}`, async (rec) => {
    // A new statement day moves the close date of the statement on file.
    const statementDate =
      card.statementBalanceCents != null && v.statementDay !== card.statementDay && card.statementDate
        ? statementCloseDate(card.statementDate, v.statementDay)
        : card.statementDate;
    const [snap] = await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.accountId, card.accountId)).orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.id)).limit(1);
    const extra = extraPaymentFields({ extraPaymentCents, extraRecurring }, { ...card, ...v, statementDate, balanceCents: snap?.balanceCents ?? 0 }, today(), card);
    await rec.update(creditCards, cardId, { ...v, statementDate, ...extra });
  });
}

// ---------------------------------------------------------------- loans

export const LoanInput = z.object({
  name,
  institution: opt(z.string().trim().max(80)),
  loanType: z.enum(LOAN_TYPES).default("other"),
  balanceCents: nonNeg,
  asOf: isoDate.default(() => today()),
  rate,
  monthlyPaymentCents: nonNeg,
  extraPaymentCents: nonNeg.default(0),
  dueDay: opt(day),
  originalPrincipalCents: opt(nonNeg),
  termMonths: opt(z.number().int().positive()),
  startDate: opt(isoDate),
  studentLoanKind: opt(z.enum(["federal", "private"])),
  repaymentPlan: opt(z.enum(["standard", "graduated", "extended", "income_driven"])),
  rateType: opt(z.enum(["fixed", "variable"])),
  pursuingPslf: z.boolean().default(false),
  federalLoanType: opt(z.enum(FEDERAL_LOAN_TYPES)),
});
export type LoanInput = z.input<typeof LoanInput>;

export async function addLoan(db: DB, input: LoanInput) {
  const v = LoanInput.parse(input);
  return recordChanges(db, `Added loan: ${v.name}`, async (rec) => {
    const a = await rec.insert(accounts, { name: v.name, type: "loan", institution: v.institution, isLiability: true, annualRate: v.rate });
    await rec.insert(balanceSnapshots, { accountId: a.id, asOf: v.asOf, balanceCents: v.balanceCents });
    return rec.insert(loans, {
      accountId: a.id,
      loanType: v.loanType,
      rate: v.rate,
      monthlyPaymentCents: v.monthlyPaymentCents,
      extraPaymentCents: v.extraPaymentCents,
      dueDay: v.dueDay,
      originalPrincipalCents: v.originalPrincipalCents,
      termMonths: v.termMonths,
      startDate: v.startDate,
      studentLoanKind: v.loanType === "student" ? v.studentLoanKind : null,
      repaymentPlan: v.loanType === "student" ? v.repaymentPlan : null,
      rateType: v.rateType,
      pursuingPslf: v.loanType === "student" && v.studentLoanKind !== "private" && v.pursuingPslf,
      federalLoanType: v.loanType === "student" && v.studentLoanKind !== "private" ? v.federalLoanType : null,
    });
  });
}

// ---------------------------------------------------------------- retirement

export const RetirementInput = z.object({
  kind: z.enum(["401k", "roth_ira"]),
  name,
  institution: opt(z.string().trim().max(80)),
  balanceCents: nonNeg,
  asOf: isoDate.default(() => today()),
  traditionalPct: opt(rate),
  rothPct: opt(rate),
  matchRate: opt(z.number().min(0).max(2)),
  matchUpToPct: opt(rate),
  annualContributionCents: opt(nonNeg),
  contributedThisYearCents: opt(nonNeg),
  goalCents: opt(nonNeg),
  goalDate: opt(isoDate),
  expectedReturn: rate.default(0.07),
  vestedPct: opt(rate),
  vestingSchedule: opt(z.enum(VESTING_SCHEDULES)),
  vestingYears: opt(z.number().int().min(1).max(10)),
  vestingStartDate: opt(isoDate),
  employerBalanceCents: opt(nonNeg),
})
  .refine((v) => !(v.vestingSchedule === "cliff" || v.vestingSchedule === "graded") || v.vestingYears != null, {
    message: "Vesting: enter the years until it's all yours.",
    path: ["vestingYears"],
  })
  .refine((v) => !(v.vestingSchedule === "cliff" || v.vestingSchedule === "graded") || v.vestingStartDate != null, {
    message: "Vesting: pick the date the years count from (usually your hire date).",
    path: ["vestingStartDate"],
  });
export type RetirementInput = z.input<typeof RetirementInput>;

export async function addRetirementAccount(db: DB, input: RetirementInput) {
  const v = RetirementInput.parse(input);
  const { kind, name: n, institution, balanceCents, asOf, contributedThisYearCents, ...settings } = v;
  return recordChanges(db, `Added ${kind === "401k" ? "401(k)" : "Roth IRA"}: ${n}`, async (rec) => {
    const a = await rec.insert(accounts, { name: n, type: kind, institution, annualRate: settings.expectedReturn });
    await rec.insert(balanceSnapshots, { accountId: a.id, asOf, balanceCents });
    if (kind === "roth_ira" && contributedThisYearCents) {
      await rec.insert(iraContributions, {
        accountId: a.id,
        date: asOf,
        taxYear: Number(asOf.slice(0, 4)),
        amountCents: contributedThisYearCents,
        note: "Entered at setup",
      });
    }
    return rec.insert(retirementSettings, { accountId: a.id, ...settings });
  });
}

// ---------------------------------------------------------------- recurring & goals

export const RecurringInput = z.object({
  name,
  kind: z.enum(["subscription", "bill"]),
  amountCents: nonNeg,
  currency: z.enum(["USD", "CAD", "GBP", "EUR"]).default("USD"),
  frequency: z.enum(FREQUENCIES).default("monthly"),
  nextChargeOn: opt(isoDate),
  paidWithAccountId: opt(z.number().int()),
  category: z.string().default("other"),
});
export type RecurringInput = z.input<typeof RecurringInput>;

export async function addRecurring(db: DB, input: RecurringInput) {
  const v = RecurringInput.parse(input);
  return recordChanges(db, `Added ${v.kind}: ${v.name}`, (rec) => rec.insert(recurringExpenses, v));
}

export const GoalInput = z.object({
  name,
  targetCents: nonNeg,
  targetDate: opt(isoDate),
  linkedAccountId: opt(z.number().int()),
  monthlyContributionCents: opt(nonNeg),
});
export type GoalInput = z.input<typeof GoalInput>;

export async function addSavingsGoal(db: DB, input: GoalInput) {
  const v = GoalInput.parse(input);
  return recordChanges(db, `Added goal: ${v.name}`, (rec) => rec.insert(savingsGoals, v));
}

// ---------------------------------------------------------------- balances & deletes

export const BalanceUpdates = z.array(
  z.object({ accountId: z.number().int(), balanceCents: cents, asOf: isoDate.default(() => today()) }),
);

/** Latest statement balance for a card's account (null clears it). The statement date is the last close day on/before `asOf`. */
export const StatementUpdates = z
  .array(z.object({ accountId: z.number().int(), statementBalanceCents: cents.nullable(), asOf: isoDate.default(() => today()) }))
  .default([]);

/** Append a snapshot per changed account (and update card statements), all in one "Updated balances" history entry. */
export async function updateBalances(db: DB, updates: z.input<typeof BalanceUpdates>, statements: z.input<typeof StatementUpdates> = []) {
  const v = BalanceUpdates.parse(updates);
  const st = StatementUpdates.parse(statements);
  const n = v.length;
  const label = n === 0 ? "Updated card statement balances" : `Updated ${n} balance${n === 1 ? "" : "s"}`;
  return recordChanges(db, label, async (rec) => {
    for (const u of v) await rec.insert(balanceSnapshots, u);
    for (const u of st) {
      const [card] = await rec.db.select().from(creditCards).where(eq(creditCards.accountId, u.accountId));
      if (!card) throw new Error("Statement balances apply to credit cards only.");
      const statementDate = u.statementBalanceCents == null ? null : statementCloseDate(u.asOf, card.statementDay);
      // Fees belong to one statement: a new statement starts without them (set them on the Cards page if it has any).
      await rec.update(creditCards, card.id, {
        statementBalanceCents: u.statementBalanceCents,
        statementDate,
        ...(statementDate !== card.statementDate ? { statementFeesCents: null } : {}),
      });
    }
  });
}

const DELETABLE = {
  account: accounts,
  income: incomeSources,
  recurring: recurringExpenses,
  goal: savingsGoals,
  promotion: cardPromotions,
} as const;
export type DeletableKind = keyof typeof DELETABLE;

/** Delete a record (and, for accounts, everything attached). Undoable from History. */
export async function deleteRecord(db: DB, kind: DeletableKind, id: number, label: string) {
  return recordChanges(db, `Deleted ${label}`, (rec) => rec.delete(DELETABLE[kind], id));
}

// ---------------------------------------------------------------- edits
//
// Each edit takes the same input as its "add" counterpart (so one form serves both) and is one
// undoable history entry. A changed balance appends a dated snapshot instead of overwriting history.

async function latestBalance(db: Recorder["db"], accountId: number) {
  const [row] = await db
    .select()
    .from(balanceSnapshots)
    .where(eq(balanceSnapshots.accountId, accountId))
    .orderBy(desc(balanceSnapshots.asOf), desc(balanceSnapshots.id))
    .limit(1);
  return row?.balanceCents ?? null;
}

async function snapshotIfChanged(rec: Recorder, accountId: number, balanceCents: number | null | undefined, asOf: string) {
  if (balanceCents == null) return;
  if ((await latestBalance(rec.db, accountId)) === balanceCents) return;
  await rec.insert(balanceSnapshots, { accountId, asOf, balanceCents });
}

async function getOrThrow<T>(rows: Promise<T[]>, what: string): Promise<T> {
  const [row] = await rows;
  if (!row) throw new Error(`That ${what} isn't there anymore. Refresh the page and try again.`);
  return row;
}

export async function updateIncome(db: DB, id: number, input: IncomeInput) {
  const v = IncomeInput.parse(input);
  await getOrThrow(db.select().from(incomeSources).where(eq(incomeSources.id, id)), "income");
  return recordChanges(db, `Edited income: ${v.name}`, (rec) => rec.update(incomeSources, id, v));
}

export async function updateAccount(db: DB, id: number, input: AccountInput) {
  const v = AccountInput.parse(input);
  await getOrThrow(db.select().from(accounts).where(and(eq(accounts.id, id))), "account");
  return recordChanges(db, `Edited account: ${v.name}`, async (rec) => {
    await rec.update(accounts, id, { name: v.name, type: v.type, institution: v.institution, annualRate: v.annualRate, minBalanceCents: v.minBalanceCents });
    await snapshotIfChanged(rec, id, v.balanceCents, v.asOf);
  });
}

export const CardEditInput = CardInput.omit({ promotions: true, minPaymentCents: true });
export type CardEditInput = z.input<typeof CardEditInput>;

/** Edit everything about a card except its special rates (those have their own form on the Cards page). */
export async function updateCreditCard(db: DB, cardId: number, input: CardEditInput) {
  const v = CardEditInput.parse(input);
  const card = await getOrThrow(db.select().from(creditCards).where(eq(creditCards.id, cardId)), "card");
  const product = v.cardProductId ? (await db.select().from(cardProducts).where(eq(cardProducts.id, v.cardProductId)))[0] : undefined;
  if (v.cardProductId && !product) throw new Error("That card isn't in the list anymore. Pick another or leave it blank.");
  const display = v.nickname || product?.name || "Credit card";
  return recordChanges(db, `Edited card: ${display} ••${v.last4}`, async (rec) => {
    await rec.update(accounts, card.accountId, { name: display, institution: product?.issuer ?? null, annualRate: v.apr });
    // A changed statement balance (or statement day) dates the statement on file afresh.
    const statementChanged = v.statementBalanceCents !== card.statementBalanceCents || v.statementDay !== card.statementDay;
    const statementDate =
      v.statementBalanceCents == null ? null : statementChanged ? statementCloseDate(v.asOf, v.statementDay) : card.statementDate;
    await rec.update(creditCards, cardId, {
      cardProductId: product?.id ?? null,
      last4: v.last4,
      creditLimitCents: v.creditLimitCents,
      apr: v.apr,
      statementDay: v.statementDay,
      dueDay: v.dueDay,
      autopay: v.autopay,
      statementBalanceCents: v.statementBalanceCents,
      statementDate,
      statementFeesCents: v.statementFeesCents,
      payStrategy: v.payStrategy,
      ...extraPaymentFields(v, { ...v, statementDate }, v.asOf, card),
      openedOn: v.openedOn,
      annualFeeMonth: v.annualFeeMonth,
      annualFeeCents: v.annualFeeCents,
    });
    await snapshotIfChanged(rec, card.accountId, v.balanceCents, v.asOf);
  });
}

export async function updateLoan(db: DB, loanId: number, input: LoanInput) {
  const v = LoanInput.parse(input);
  const loan = await getOrThrow(db.select().from(loans).where(eq(loans.id, loanId)), "loan");
  const student = v.loanType === "student";
  return recordChanges(db, `Edited loan: ${v.name}`, async (rec) => {
    await rec.update(accounts, loan.accountId, { name: v.name, institution: v.institution, annualRate: v.rate });
    await rec.update(loans, loanId, {
      loanType: v.loanType,
      rate: v.rate,
      monthlyPaymentCents: v.monthlyPaymentCents,
      extraPaymentCents: v.extraPaymentCents,
      dueDay: v.dueDay,
      originalPrincipalCents: v.originalPrincipalCents,
      termMonths: v.termMonths,
      startDate: v.startDate,
      studentLoanKind: student ? v.studentLoanKind : null,
      repaymentPlan: student ? v.repaymentPlan : null,
      rateType: v.rateType,
      pursuingPslf: student && v.studentLoanKind !== "private" && v.pursuingPslf,
      federalLoanType: student && v.studentLoanKind !== "private" ? v.federalLoanType : null,
    });
    await snapshotIfChanged(rec, loan.accountId, v.balanceCents, v.asOf);
  });
}

/** Edit a 401(k) or Roth IRA (its kind can't change). Contributions are recorded on the Retirement page. */
export async function updateRetirementAccount(db: DB, accountId: number, input: RetirementInput) {
  const v = RetirementInput.parse(input);
  const settings = await getOrThrow(db.select().from(retirementSettings).where(eq(retirementSettings.accountId, accountId)), "retirement account");
  // The kind can't change, and contributions are recorded on the Retirement page.
  const { name: n, institution, balanceCents, asOf, ...all } = v;
  const rest = Object.fromEntries(Object.entries(all).filter(([k]) => k !== "kind" && k !== "contributedThisYearCents")) as Omit<typeof all, "kind" | "contributedThisYearCents">;
  return recordChanges(db, `Edited retirement account: ${n}`, async (rec) => {
    await rec.update(accounts, accountId, { name: n, institution, annualRate: rest.expectedReturn });
    await rec.update(retirementSettings, settings.id, rest);
    await snapshotIfChanged(rec, accountId, balanceCents, asOf);
  });
}

export async function updateRecurring(db: DB, id: number, input: RecurringInput) {
  const v = RecurringInput.parse(input);
  await getOrThrow(db.select().from(recurringExpenses).where(eq(recurringExpenses.id, id)), "bill");
  return recordChanges(db, `Edited ${v.kind}: ${v.name}`, (rec) => rec.update(recurringExpenses, id, v));
}

export async function updateSavingsGoal(db: DB, id: number, input: GoalInput) {
  const v = GoalInput.parse(input);
  await getOrThrow(db.select().from(savingsGoals).where(eq(savingsGoals.id, id)), "goal");
  return recordChanges(db, `Edited goal: ${v.name}`, (rec) => rec.update(savingsGoals, id, v));
}
