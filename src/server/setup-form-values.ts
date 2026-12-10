/**
 * A setup record's current values as its form would submit them: the inverse of `setup-forms`.
 *
 * The setup wizard saves one screen at a time through the same parsers as the full forms. It starts
 * from these values and overlays the screen's fields, so every field not on the screen is saved
 * unchanged. A field missing here would be wiped on save; `setup-form-values.test.ts` round-trips a
 * fully filled record of each kind to catch that.
 */
import { today } from "@/core/dates";
import type { FieldRecords } from "@/core/setup-fields";

export type FormValues = Record<string, string>;

/** Cents → "12.34"; empty when not set. */
export const dollars = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2));
/** 0.2499 → "24.99"; empty when not set. */
export const pctVal = (r: number | null | undefined) => (r == null ? "" : String(Math.round(r * 10000) / 100));
const str = (v: string | number | null | undefined) => (v == null ? "" : String(v));
const on = (b: boolean | null | undefined) => (b ? "on" : "");

export function accountValues(a: FieldRecords["account"]): FormValues {
  return {
    name: a.name,
    type: a.type,
    balance: dollars(a.balanceCents),
    minBalance: dollars(a.minBalanceCents),
    institution: str(a.institution),
    apy: pctVal(a.annualRate),
  };
}

export function incomeValues(i: FieldRecords["income"]): FormValues {
  return {
    name: i.name,
    kind: i.kind,
    net: dollars(i.netPerPaycheckCents),
    irregular: on(i.irregular),
    frequency: i.payFrequency,
    nextPayday: str(i.nextPayday),
    startDate: str(i.startDate),
    depositAccountId: str(i.depositAccountId),
    deposit2Account: str(i.deposit2AccountId),
    deposit2By: i.deposit2Pct != null ? "pct" : "amount",
    deposit2Value: i.deposit2Pct != null ? pctVal(i.deposit2Pct) : dollars(i.deposit2AmountCents),
    deposit3Account: str(i.deposit3AccountId),
    deposit3By: i.deposit3Pct != null ? "pct" : "amount",
    deposit3Value: i.deposit3Pct != null ? pctVal(i.deposit3Pct) : dollars(i.deposit3AmountCents),
    gross: dollars(i.grossAnnualCents),
    payLagDays: str(i.payLagDays ?? 0),
    paydayShift: i.paydayShift,
    pretax401k: dollars(i.pretax401kCents),
    roth401k: dollars(i.roth401kCents),
    health: dollars(i.healthCents),
    hsaFsa: dollars(i.hsaFsaCents),
    taxes: dollars(i.taxesCents),
    otherDeductions: dollars(i.otherDeductionsCents),
  };
}

/** The card's nickname: its account name, unless that's just the card's own name or the default. */
export function cardNickname(c: FieldRecords["card"]): string {
  return c.account.name !== c.product?.name && c.account.name !== "Credit card" ? c.account.name : "";
}

export function cardValues(c: FieldRecords["card"], now = today()): FormValues {
  // A one-time extra whose payment has passed is gone (as on the card form).
  const expired = !!c.extraPaymentUntil && c.extraPaymentUntil < now;
  return {
    cardProductId: str(c.cardProductId),
    nickname: cardNickname(c),
    last4: c.last4,
    balance: dollars(c.account.balanceCents),
    limit: dollars(c.creditLimitCents),
    apr: pctVal(c.apr),
    dueDay: str(c.dueDay),
    statementBalance: dollars(c.statementBalanceCents),
    statementDay: str(c.statementDay),
    statementFees: dollars(c.statementFeesCents),
    payStrategy: c.payStrategySetting,
    extraPayment: expired ? "" : dollars(c.extraPaymentCents),
    extraRecurring: on(!c.extraPaymentUntil || expired),
    autopay: on(c.autopay),
    openedOn: str(c.openedOn),
    annualFeeMonth: str(c.annualFeeMonth),
    annualFee: dollars(c.annualFeeCents),
  };
}

export function loanValues(l: FieldRecords["loan"]): FormValues {
  return {
    name: l.account.name,
    institution: str(l.account.institution),
    loanType: l.loanType,
    balance: dollars(l.account.balanceCents),
    rate: pctVal(l.rate),
    payment: dollars(l.monthlyPaymentCents),
    extra: dollars(l.extraPaymentCents),
    dueDay: str(l.dueDay),
    termMonths: str(l.termMonths),
    rateType: str(l.rateType),
    studentLoanKind: str(l.studentLoanKind),
    federalLoanType: str(l.federalLoanType),
    repaymentPlan: str(l.repaymentPlan),
    pursuingPslf: on(l.pursuingPslf),
  };
}

/** "Put in so far this year" is left out: it's recorded as a contribution when the account is added. */
export function retirementValues(r: FieldRecords["retirement"]): FormValues {
  return {
    kind: r.account.type,
    name: r.account.name,
    institution: str(r.account.institution),
    balance: dollars(r.account.balanceCents),
    traditionalPct: pctVal(r.traditionalPct),
    rothPct: pctVal(r.rothPct),
    matchRate: pctVal(r.matchRate),
    matchUpToPct: pctVal(r.matchUpToPct),
    annualContribution: dollars(r.annualContributionCents),
    goal: dollars(r.goalCents),
    goalDate: str(r.goalDate),
    expectedReturn: pctVal(r.expectedReturn),
    vestingSchedule: str(r.vestingSchedule),
    vestingYears: str(r.vestingYears),
    vestingStartDate: str(r.vestingStartDate),
    employerBalance: dollars(r.employerBalanceCents),
    vestedPct: pctVal(r.vestedPct),
  };
}

export function recurringValues(b: FieldRecords["recurring"]): FormValues {
  return {
    name: b.name,
    kind: b.kind,
    amount: dollars(b.amountCents),
    currency: b.currency,
    frequency: b.frequency,
    nextChargeOn: str(b.nextChargeOn),
    paidWithAccountId: str(b.paidWithAccountId),
    category: b.category,
  };
}

export function goalValues(g: FieldRecords["goal"]): FormValues {
  return {
    name: g.name,
    target: dollars(g.targetCents),
    targetDate: str(g.targetDate),
    linkedAccountId: str(g.linkedAccountId),
    monthly: dollars(g.monthlyContributionCents),
  };
}

/**
 * Housing, with the home's value (its asset account's balance). The mortgage isn't here: once linked,
 * saving keeps the link, and its own values live on the loan.
 */
export function housingValues(h: FieldRecords["housing"], homeValueCents?: number | null): FormValues {
  if (h.mode === "rent") {
    return {
      mode: "rent",
      rent: dollars(h.monthlyRentCents),
      rentersInsurance: dollars(h.rentersInsuranceMonthlyCents),
      leaseEndsOn: str(h.leaseEndsOn),
      paidWithAccountId: str(h.paidWithAccountId),
    };
  }
  return {
    mode: "own",
    // Kept, or saving any screen would unlink the mortgage.
    mortgageLoanId: str(h.mortgageLoanId),
    escrow: dollars(h.escrowMonthlyCents),
    hoa: dollars(h.hoaMonthlyCents),
    propertyTax: dollars(h.propertyTaxAnnualCents),
    homeInsurance: dollars(h.homeInsuranceAnnualCents),
    homeValue: dollars(homeValueCents),
    paidWithAccountId: str(h.paidWithAccountId),
  };
}

/** Values → FormData, leaving out empty ones (as an empty input or an unticked box would). */
export function toFormData(values: FormValues): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) if (v !== "") fd.set(k, v);
  return fd;
}
