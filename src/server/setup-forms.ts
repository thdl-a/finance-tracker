/**
 * Setup forms → service inputs. Shared by the full add/edit forms and the setup wizard (which fills in a
 * record's current values and overlays one screen's fields), so both parse and validate the same way.
 *
 * Fields that can be "added later" (a card's APR and limit, a loan's rate and payment, a bill's amount,
 * a goal's target) are optional: empty saves as null. Everything else keeps its rules.
 */
import { guessBillCategory, guessBillKind } from "@/core/bills";
import { nextDayOfMonth, today, type ISODate } from "@/core/dates";
import { bool, FieldError, int, money, pct, required, s } from "./form-data";
import type { AccountInput, CardInput, GoalInput, IncomeInput, LoanInput, RecurringInput, RetirementInput } from "@/services/setup";
import type { HousingInput } from "@/services/housing";

export function incomeFromForm(fd: FormData): IncomeInput {
  return {
    name: s(fd, "name") ?? "",
    kind: (s(fd, "kind") ?? "salary") as "salary",
    grossAnnualCents: money(fd, "gross"),
    payFrequency: (s(fd, "frequency") ?? "biweekly") as "biweekly",
    nextPayday: s(fd, "nextPayday"),
    payLagDays: int(fd, "payLagDays"),
    netPerPaycheckCents: required(money(fd, "net"), "net"),
    pretax401kCents: money(fd, "pretax401k"),
    roth401kCents: money(fd, "roth401k"),
    healthCents: money(fd, "health"),
    hsaFsaCents: money(fd, "hsaFsa"),
    taxesCents: money(fd, "taxes"),
    otherDeductionsCents: money(fd, "otherDeductions"),
    depositAccountId: int(fd, "depositAccountId"),
    startDate: s(fd, "startDate"),
    paydayShift: (s(fd, "paydayShift") ?? "before") as "before",
    irregular: bool(fd, "irregular"),
    ...depositRow(fd, 2),
    ...depositRow(fd, 3),
  };
}

/** The second or third account a paycheck is split into: the account, and dollars or a percentage. */
function depositRow<N extends 2 | 3>(fd: FormData, n: N) {
  const byPct = s(fd, `deposit${n}By`) === "pct";
  const row = {
    accountId: int(fd, `deposit${n}Account`),
    amountCents: byPct ? null : money(fd, `deposit${n}Value`),
    pct: byPct ? pct(fd, `deposit${n}Value`) : null,
  };
  return { [`deposit${n}AccountId`]: row.accountId, [`deposit${n}AmountCents`]: row.amountCents, [`deposit${n}Pct`]: row.pct } as Record<`deposit${N}AccountId` | `deposit${N}AmountCents` | `deposit${N}Pct`, number | null>;
}

export function accountFromForm(fd: FormData): AccountInput {
  return {
    name: s(fd, "name") ?? "",
    type: (s(fd, "type") ?? "checking") as "checking",
    institution: s(fd, "institution"),
    balanceCents: money(fd, "balance") ?? 0,
    annualRate: pct(fd, "apy"),
    minBalanceCents: money(fd, "minBalance"),
  };
}

/** How the card is paid: the strategy and any extra on top (every month unless "Every month" is unticked). */
export function payFieldsFromForm(fd: FormData): { payStrategy: "auto" | "statement_full" | "minimum"; extraPaymentCents: number | null; extraRecurring: boolean } {
  const strategy = s(fd, "payStrategy");
  return {
    payStrategy: strategy === "statement_full" || strategy === "minimum" ? strategy : "auto",
    extraPaymentCents: money(fd, "extraPayment"),
    extraRecurring: bool(fd, "extraRecurring"),
  };
}

/** A card's fields shared by add and edit (special rates are added separately). */
export function cardFromForm(fd: FormData): Omit<CardInput, "promotions"> {
  return {
    cardProductId: int(fd, "cardProductId"),
    nickname: s(fd, "nickname"),
    last4: s(fd, "last4") ?? "",
    balanceCents: money(fd, "balance") ?? 0,
    statementBalanceCents: money(fd, "statementBalance"),
    statementFeesCents: money(fd, "statementFees"),
    ...payFieldsFromForm(fd),
    creditLimitCents: money(fd, "limit"),
    apr: pct(fd, "apr"),
    statementDay: int(fd, "statementDay"),
    dueDay: int(fd, "dueDay"),
    autopay: bool(fd, "autopay"),
    openedOn: s(fd, "openedOn"),
    annualFeeMonth: int(fd, "annualFeeMonth"),
    annualFeeCents: money(fd, "annualFee"),
  };
}

/** The special rate on the add-card form, if one was picked. `apr` is the card's regular APR. */
export function cardPromotionFromForm(fd: FormData, apr: number | null): NonNullable<CardInput["promotions"]> {
  const promoKind = s(fd, "promoKind");
  if (!promoKind) return [];
  if (!s(fd, "promoEndsOn")) throw new FieldError("Pick the month, day and year the promotion ends.", "promoEndsOn");
  const deferred = promoKind === "deferred_interest";
  return [
    {
      kind: promoKind as "intro_apr",
      endsOn: s(fd, "promoEndsOn") ?? "",
      promoApr: pct(fd, "promoApr") ?? 0,
      balanceCents: money(fd, "promoBalance"),
      feeCents: promoKind === "balance_transfer" ? money(fd, "promoFee") : null,
      originalAmountCents: deferred ? (money(fd, "promoOriginal") ?? money(fd, "promoBalance")) : null,
      purchasedOn: deferred ? s(fd, "promoPurchasedOn") : null,
      // Store cards charge back at the purchase APR unless the terms say otherwise.
      retroApr: deferred ? (pct(fd, "promoRetroApr") ?? apr) : null,
    },
  ];
}

/** A loan or retirement account left unnamed is called by its type. */
const LOAN_NAME: Record<string, string> = { student: "Student loan", auto: "Car loan", mortgage: "Mortgage", personal: "Personal loan", other: "Loan" };

export function loanFromForm(fd: FormData): LoanInput {
  const loanType = (s(fd, "loanType") ?? "other") as "other";
  return {
    name: s(fd, "name") ?? LOAN_NAME[loanType] ?? "Loan",
    institution: s(fd, "institution"),
    loanType,
    balanceCents: required(money(fd, "balance"), "balance"),
    rate: pct(fd, "rate"),
    monthlyPaymentCents: money(fd, "payment"),
    extraPaymentCents: money(fd, "extra") ?? 0,
    dueDay: int(fd, "dueDay"),
    termMonths: int(fd, "termMonths"),
    rateType: s(fd, "rateType") as "fixed" | undefined,
    studentLoanKind: s(fd, "studentLoanKind") as "federal" | undefined,
    repaymentPlan: s(fd, "repaymentPlan") as "standard" | undefined,
    pursuingPslf: bool(fd, "pursuingPslf"),
    federalLoanType: s(fd, "federalLoanType") as "plus" | undefined,
  };
}

export function retirementFromForm(fd: FormData): RetirementInput {
  const kind = (s(fd, "kind") ?? "401k") as "401k";
  return {
    kind,
    name: s(fd, "name") ?? (kind === "401k" ? "401(k)" : "Roth IRA"),
    institution: s(fd, "institution"),
    balanceCents: required(money(fd, "balance"), "balance"),
    traditionalPct: pct(fd, "traditionalPct"),
    rothPct: pct(fd, "rothPct"),
    matchRate: pct(fd, "matchRate"),
    matchUpToPct: pct(fd, "matchUpToPct"),
    annualContributionCents: money(fd, "annualContribution"),
    contributedThisYearCents: money(fd, "contributedThisYear"),
    goalCents: money(fd, "goal"),
    goalDate: s(fd, "goalDate"),
    expectedReturn: pct(fd, "expectedReturn") ?? 0.07,
    vestingSchedule: (s(fd, "vestingSchedule") ?? null) as "cliff" | null,
    vestingYears: int(fd, "vestingYears"),
    vestingStartDate: s(fd, "vestingStartDate"),
    employerBalanceCents: money(fd, "employerBalance"),
    vestedPct: pct(fd, "vestedPct"),
  };
}

/** Type and category are guessed from the name when the form doesn't ask; a day of the month (the bills checklist) gives the next charge date. */
export function recurringFromForm(fd: FormData, now: ISODate = today()): RecurringInput {
  const name = s(fd, "name") ?? "";
  const category = s(fd, "category") ?? guessBillCategory(name);
  const day = int(fd, "day");
  return {
    name,
    kind: (s(fd, "kind") ?? guessBillKind(category)) as "bill",
    amountCents: money(fd, "amount"),
    currency: (s(fd, "currency") ?? "USD") as "USD",
    frequency: (s(fd, "frequency") ?? "monthly") as "monthly",
    nextChargeOn: s(fd, "nextChargeOn") ?? (day != null && day >= 1 && day <= 31 ? nextDayOfMonth(now, day) : null),
    paidWithAccountId: int(fd, "paidWithAccountId"),
    category,
  };
}

export function goalFromForm(fd: FormData): GoalInput {
  return {
    name: s(fd, "name") ?? "",
    targetCents: money(fd, "target"),
    targetDate: s(fd, "targetDate"),
    linkedAccountId: int(fd, "linkedAccountId"),
    monthlyContributionCents: money(fd, "monthly"),
  };
}

export function housingFromForm(fd: FormData): HousingInput {
  if (s(fd, "mode") === "own") {
    const mortgageBalance = money(fd, "mortgageBalance");
    const mortgagePayment = money(fd, "mortgagePayment");
    return {
      mode: "own",
      mortgageLoanId: int(fd, "mortgageLoanId"),
      // A new mortgage once its balance or payment is known; the rest can be added later on the loan.
      newMortgage:
        mortgageBalance !== null || mortgagePayment !== null
          ? {
              name: s(fd, "mortgageName") ?? "Mortgage",
              balanceCents: required(mortgageBalance, "mortgageBalance"),
              rate: pct(fd, "mortgageRate"),
              monthlyPaymentCents: mortgagePayment,
              termMonths: int(fd, "mortgageTermMonths"),
            }
          : null,
      escrowMonthlyCents: money(fd, "escrow"),
      propertyTaxAnnualCents: money(fd, "propertyTax"),
      homeInsuranceAnnualCents: money(fd, "homeInsurance"),
      hoaMonthlyCents: money(fd, "hoa"),
      homeValueCents: money(fd, "homeValue"),
      paidWithAccountId: int(fd, "paidWithAccountId"),
    };
  }
  return {
    mode: "rent",
    monthlyRentCents: money(fd, "rent"),
    rentersInsuranceMonthlyCents: money(fd, "rentersInsurance"),
    leaseEndsOn: s(fd, "leaseEndsOn"),
    paidWithAccountId: int(fd, "paidWithAccountId"),
  };
}
