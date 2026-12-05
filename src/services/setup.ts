/**
 * Write services for setup and day-to-day edits. Every function validates its input with zod and
 * writes through `recordChanges`, so each user action is one undoable history entry.
 */
import { ensureActivationReminders } from "@/catalog/rotating";
import { eq } from "drizzle-orm";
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
} from "@/db/schema";
import { today } from "@/core/dates";
import { statementCloseDate } from "@/core/statements";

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
});
export type AccountInput = z.input<typeof AccountInput>;

export async function addAccount(db: DB, input: AccountInput) {
  const v = AccountInput.parse(input);
  return recordChanges(db, `Added account: ${v.name}`, async (rec) => {
    const a = await rec.insert(accounts, { name: v.name, type: v.type, institution: v.institution, annualRate: v.annualRate });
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
  payStrategy: opt(z.enum(PAY_STRATEGIES)),
  asOf: isoDate.default(() => today()),
  creditLimitCents: nonNeg,
  apr: rate,
  statementDay: opt(day),
  dueDay: opt(day),
  minPaymentCents: opt(nonNeg),
  autopay: z.boolean().default(false),
  openedOn: opt(isoDate),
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
      statementBalanceCents: v.statementBalanceCents,
      statementDate: v.statementBalanceCents == null ? null : statementCloseDate(v.asOf, v.statementDay),
      statementFeesCents: v.statementFeesCents,
      payStrategy: v.payStrategy,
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

export const CardSettingsInput = z.object({
  cardId: z.number().int(),
  statementDay: opt(day),
  dueDay: opt(day),
  payStrategy: opt(z.enum(PAY_STRATEGIES)),
  statementFeesCents: opt(nonNeg),
  autopay: z.boolean().default(false),
});
export type CardSettingsInput = z.input<typeof CardSettingsInput>;

/** Change how a card is paid and when its statement closes / is due. */
export async function updateCardSettings(db: DB, input: CardSettingsInput) {
  const { cardId, ...v } = CardSettingsInput.parse(input);
  const [card] = await db.select().from(creditCards).where(eq(creditCards.id, cardId));
  if (!card) throw new Error("Card not found.");
  const [acct] = await db.select().from(accounts).where(eq(accounts.id, card.accountId));
  return recordChanges(db, `Updated card settings: ${acct?.name ?? "card"} ••${card.last4}`, async (rec) => {
    // A new statement day moves the close date of the statement on file.
    const statementDate =
      card.statementBalanceCents != null && v.statementDay !== card.statementDay && card.statementDate
        ? statementCloseDate(card.statementDate, v.statementDay)
        : card.statementDate;
    await rec.update(creditCards, cardId, { ...v, statementDate });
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
