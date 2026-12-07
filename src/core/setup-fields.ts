/**
 * Setup field registry: every field the setup wizard asks about, per kind of record.
 *
 * It drives the wizard screens (which fields, in which order), the "Still to add" list (fields left
 * empty and not skipped) and the Review gaps. Pure: no DB access. Records are read in the shape
 * `loadOverview` returns (housing: its table row).
 *
 * - `field` is the HTML `name` of the input in the full edit form, so `/setup?step=…&edit=…&field=<field>`
 *   can focus it.
 * - `screen` numbers a record's wizard screens, easy fields first (plan, section 3). They count per
 *   record; a screen with no field that applies to the record is passed over.
 * - `skippable`: Skip ("doesn't apply") is offered. Not for identity fields (name, type, last 4) or for
 *   values every record of the kind has that the plan would otherwise estimate or leave out (a card's
 *   APR, a loan's payment, a bill's amount): those can only be added later, so they keep showing.
 * - `remind`: an empty value shows as "Still to add". Off where empty is a real answer ("none", e.g. a
 *   yearly fee, an extra payment) or another record holds the value (a linked mortgage).
 * - `planImpact`: "high" when the value changes what the plan tells you to pay, or when.
 */
import type { housing } from "@/db/schema";
import type { Overview } from "@/services/overview";
import type { DataStepId } from "@/services/setup-progress";

/** In setup step order. */
export const FIELD_KINDS = ["account", "income", "housing", "card", "loan", "retirement", "recurring", "goal"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

/** The record each kind's fields read. */
export interface FieldRecords {
  account: Overview["bankAccounts"][number];
  income: Overview["income"][number];
  housing: typeof housing.$inferSelect;
  card: Overview["cards"][number];
  loan: Overview["loans"][number];
  retirement: Overview["retirement"][number];
  recurring: Overview["recurring"][number];
  goal: Overview["goals"][number];
}

/** Facts from outside the record that decide whether a field applies. */
export interface FieldContext {
  /** Account ids of credit cards (a bill on a card can use the card's due date). */
  cardAccountIds: ReadonlySet<number>;
}

export type PlanImpact = "high" | "low";

export interface SetupField<K extends FieldKind = FieldKind> {
  kind: K;
  field: string;
  label: string;
  step: DataStepId;
  screen: number;
  skippable: boolean;
  remind: boolean;
  planImpact: PlanImpact;
  /** Where to find it, in a few words. */
  where?: string;
  /** The stored value (null/undefined/"" = not added). */
  value: (r: FieldRecords[K]) => unknown;
  /** Only asked when this holds (e.g. student-loan questions for student loans). Always asked when absent. */
  appliesTo?: (r: FieldRecords[K], ctx: FieldContext) => boolean;
}

/** Entry defaults: skippable, reminded, low impact. */
type Entry<K extends FieldKind> = Omit<SetupField<K>, "kind" | "step" | "skippable" | "remind" | "planImpact"> &
  Partial<Pick<SetupField<K>, "skippable" | "remind" | "planImpact">>;

function define<K extends FieldKind>(kind: K, step: DataStepId, entries: Entry<K>[]): SetupField<K>[] {
  return entries.map((e) => ({ kind, step, skippable: true, remind: true, planImpact: "low" as const, ...e }));
}

/** Name, type, last 4: always asked, never skipped, never empty once saved. */
const identity = { skippable: false, remind: false } as const;
/** Empty means "none": asked, never reminded. */
const optional = { remind: false } as const;
/** A balance, when the record has one on file (accounts get one when added). */
const balanceOf = (a: { balanceCents: number; asOf: string | null }) => (a.asOf == null ? null : a.balanceCents);

const SAVINGS_TYPES = ["savings", "hysa", "brokerage", "hsa"];
const FEE_TYPES = ["checking", "savings", "hysa"];
const NON_MONTHLY = ["quarterly", "semiannual", "annual"];
const is401k = (r: FieldRecords["retirement"]) => r.account.type === "401k";
const isStudent = (l: FieldRecords["loan"]) => l.loanType === "student";
/** A mortgage not linked yet: the own form creates one. Once linked, the loan holds these values. */
const noMortgageYet = (h: FieldRecords["housing"]) => h.mode === "own" && h.mortgageLoanId == null;

export const SETUP_FIELDS: { [K in FieldKind]: SetupField<K>[] } = {
  account: define("account", "accounts", [
    { field: "type", label: "Type", screen: 1, ...identity, value: (a) => a.type },
    { field: "name", label: "Name", screen: 1, ...identity, value: (a) => a.name },
    { field: "balance", label: "Current balance", screen: 1, skippable: false, where: "Your banking app", value: balanceOf },
    { field: "minBalance", label: "Minimum balance to avoid fees", screen: 2, ...optional, where: "Your bank's fee schedule", value: (a) => a.minBalanceCents, appliesTo: (a) => FEE_TYPES.includes(a.type) },
    { field: "institution", label: "Bank or company", screen: 2, ...optional, value: (a) => a.institution },
    { field: "apy", label: "Interest rate per year", screen: 2, where: "Your banking app, as APY", value: (a) => a.annualRate, appliesTo: (a) => SAVINGS_TYPES.includes(a.type) },
  ]),

  income: define("income", "income", [
    { field: "name", label: "Employer / source", screen: 1, ...identity, value: (i) => i.name },
    { field: "net", label: "Take-home pay", screen: 1, skippable: false, planImpact: "high", where: "'Net pay' on your pay stub", value: (i) => i.netPerPaycheckCents },
    { field: "frequency", label: "How often you're paid", screen: 1, ...identity, value: (i) => i.payFrequency },
    { field: "irregular", label: "Pay changes from paycheck to paycheck", screen: 1, ...optional, value: (i) => i.irregular },
    { field: "nextPayday", label: "Next payday", screen: 2, planImpact: "high", where: "Your pay stub or pay calendar", value: (i) => i.nextPayday },
    { field: "depositAccountId", label: "Deposited into", screen: 2, value: (i) => i.depositAccountId },
    { field: "gross", label: "Yearly pay before taxes", screen: 3, where: "Your offer letter or W-2", value: (i) => i.grossAnnualCents },
    { field: "kind", label: "Type", screen: 3, ...optional, value: (i) => i.kind },
    { field: "payLagDays", label: "Pay covers an earlier week", screen: 4, ...optional, value: (i) => i.payLagDays },
    { field: "paydayShift", label: "Payday on a weekend or holiday", screen: 4, ...optional, value: (i) => i.paydayShift },
    { field: "startDate", label: "Job start date", screen: 3, ...optional, value: (i) => i.startDate },
    { field: "pretax401k", label: "401(k) before tax", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.pretax401kCents },
    { field: "roth401k", label: "Roth 401(k)", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.roth401kCents },
    { field: "health", label: "Health / dental / vision", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.healthCents },
    { field: "hsaFsa", label: "Health savings (HSA/FSA)", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.hsaFsaCents },
    { field: "taxes", label: "Taxes", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.taxesCents },
    { field: "otherDeductions", label: "Other deductions", screen: 5, ...optional, where: "Your pay stub", value: (i) => i.otherDeductionsCents },
  ]),

  housing: define("housing", "housing", [
    { field: "mode", label: "Rent or own", screen: 1, ...identity, value: (h) => h.mode },
    // Rent
    { field: "rent", label: "Monthly rent", screen: 2, skippable: false, planImpact: "high", where: "Your lease", value: (h) => h.monthlyRentCents, appliesTo: (h) => h.mode === "rent" },
    { field: "paidWithAccountId", label: "Rent paid with", screen: 2, value: (h) => h.paidWithAccountId, appliesTo: (h) => h.mode === "rent" },
    { field: "rentersInsurance", label: "Renter's insurance", screen: 3, where: "Your insurance bill", value: (h) => h.rentersInsuranceMonthlyCents, appliesTo: (h) => h.mode === "rent" },
    { field: "leaseEndsOn", label: "Lease end date", screen: 3, where: "Your lease", value: (h) => h.leaseEndsOn, appliesTo: (h) => h.mode === "rent" },
    // Own. The mortgage's own values (payment, rate…) are on its loan once it's linked.
    { field: "mortgagePayment", label: "Mortgage payment", screen: 2, planImpact: "high", where: "Your mortgage statement", value: (h) => h.mortgageLoanId, appliesTo: (h) => h.mode === "own" },
    { field: "mortgageBalance", label: "Mortgage balance", screen: 2, ...optional, where: "Your mortgage statement", value: (h) => h.mortgageLoanId, appliesTo: noMortgageYet },
    { field: "mortgageRate", label: "Mortgage interest rate", screen: 3, ...optional, where: "Your mortgage statement", value: (h) => h.mortgageLoanId, appliesTo: noMortgageYet },
    { field: "mortgageTermMonths", label: "Mortgage term", screen: 3, ...optional, value: (h) => h.mortgageLoanId, appliesTo: noMortgageYet },
    { field: "escrow", label: "Escrow", screen: 3, where: "Your mortgage statement", value: (h) => h.escrowMonthlyCents, appliesTo: (h) => h.mode === "own" },
    { field: "hoa", label: "HOA / condo fees", screen: 3, ...optional, value: (h) => h.hoaMonthlyCents, appliesTo: (h) => h.mode === "own" },
    { field: "homeValue", label: "Estimated home value", screen: 4, where: "A home value site, e.g. Zillow", value: (h) => h.homeValueAccountId, appliesTo: (h) => h.mode === "own" },
    // Separate bills only when not paid through escrow.
    { field: "propertyTax", label: "Property tax", screen: 4, where: "Your tax bill", value: (h) => h.propertyTaxAnnualCents, appliesTo: (h) => h.mode === "own" && !h.escrowMonthlyCents },
    { field: "homeInsurance", label: "Home insurance", screen: 4, where: "Your insurance bill", value: (h) => h.homeInsuranceAnnualCents, appliesTo: (h) => h.mode === "own" && !h.escrowMonthlyCents },
  ]),

  card: define("card", "cards", [
    { field: "cardProductId", label: "Card", screen: 1, ...optional, value: (c) => c.cardProductId },
    { field: "nickname", label: "Nickname", screen: 1, ...optional, value: (c) => c.account.name },
    { field: "last4", label: "Last 4 digits", screen: 1, ...identity, value: (c) => c.last4 },
    { field: "balance", label: "Current balance", screen: 1, skippable: false, where: "Your card's app", value: (c) => balanceOf(c.account) },
    { field: "dueDay", label: "Payment due day", screen: 2, skippable: false, planImpact: "high", where: "Your statement, by 'Payment due date'", value: (c) => c.dueDay },
    { field: "apr", label: "Interest rate (APR)", screen: 2, skippable: false, planImpact: "high", where: "Your statement, under 'Interest charges'", value: (c) => c.apr },
    { field: "limit", label: "Credit limit", screen: 2, where: "Your statement or card's app", value: (c) => c.creditLimitCents },
    { field: "statementBalance", label: "Statement balance", screen: 3, where: "Your last statement", value: (c) => c.statementBalanceCents },
    { field: "statementDay", label: "Statement closing day", screen: 3, where: "Your statement, as 'Closing date'", value: (c) => c.statementDay },
    { field: "statementFees", label: "Fees on last statement", screen: 3, ...optional, where: "Your last statement", value: (c) => c.statementFeesCents },
    { field: "autopay", label: "Autopay", screen: 4, ...optional, value: (c) => c.autopay },
    { field: "payStrategy", label: "How you usually pay", screen: 4, ...optional, value: (c) => c.payStrategySetting },
    { field: "extraPayment", label: "Extra payment", screen: 4, ...optional, value: (c) => c.extraPaymentCents },
    // Add form only: special rates are edited on the Cards page.
    { field: "promoKind", label: "Special rate", screen: 5, ...optional, value: (c) => (c.promotions.length ? c.promotions[0].kind : null) },
    { field: "openedOn", label: "Date opened", screen: 6, where: "Your card account's details", value: (c) => c.openedOn },
    { field: "annualFeeMonth", label: "Month of the yearly fee", screen: 6, ...optional, value: (c) => c.annualFeeMonth },
    { field: "annualFee", label: "Yearly fee", screen: 6, ...optional, where: "The card's terms", value: (c) => c.annualFeeCents },
  ]),

  loan: define("loan", "loans", [
    { field: "loanType", label: "Type", screen: 1, ...identity, value: (l) => l.loanType },
    { field: "name", label: "Name", screen: 1, ...identity, value: (l) => l.account.name },
    { field: "balance", label: "Current balance", screen: 1, skippable: false, where: "Your loan statement", value: (l) => balanceOf(l.account) },
    { field: "payment", label: "Monthly payment", screen: 2, skippable: false, planImpact: "high", where: "Your loan statement", value: (l) => l.monthlyPaymentCents },
    { field: "dueDay", label: "Due day", screen: 2, skippable: false, planImpact: "high", where: "Your loan statement", value: (l) => l.dueDay },
    { field: "rate", label: "Interest rate", screen: 3, skippable: false, where: "Your loan statement", value: (l) => l.rate },
    { field: "studentLoanKind", label: "Federal or private", screen: 3, where: "studentaid.gov lists federal loans", value: (l) => l.studentLoanKind, appliesTo: isStudent },
    { field: "federalLoanType", label: "Federal loan type", screen: 4, where: "studentaid.gov", value: (l) => l.federalLoanType, appliesTo: (l) => isStudent(l) && l.studentLoanKind === "federal" },
    { field: "repaymentPlan", label: "Repayment plan", screen: 4, where: "Your loan servicer's website", value: (l) => l.repaymentPlan, appliesTo: isStudent },
    { field: "pursuingPslf", label: "Public service loan forgiveness", screen: 4, ...optional, value: (l) => l.pursuingPslf, appliesTo: (l) => isStudent(l) && l.studentLoanKind !== "private" },
    { field: "institution", label: "Bank or company", screen: 5, ...optional, value: (l) => l.account.institution },
    { field: "extra", label: "Extra you pay each month", screen: 5, ...optional, value: (l) => l.extraPaymentCents },
    { field: "termMonths", label: "Months left to pay", screen: 5, ...optional, where: "Your loan statement", value: (l) => l.termMonths },
    { field: "rateType", label: "Can the rate change?", screen: 5, ...optional, value: (l) => l.rateType },
  ]),

  retirement: define("retirement", "retirement", [
    { field: "kind", label: "Kind of account", screen: 1, ...identity, value: (r) => r.account.type },
    { field: "name", label: "Name", screen: 1, ...identity, value: (r) => r.account.name },
    { field: "balance", label: "Current balance", screen: 1, skippable: false, where: "Your 401(k) or IRA website", value: (r) => balanceOf(r.account) },
    // 401(k)
    { field: "traditionalPct", label: "% of pay you put in", screen: 2, where: "Your 401(k) website or pay stub", value: (r) => r.traditionalPct, appliesTo: is401k },
    { field: "matchRate", label: "Employer match", screen: 2, where: "Your plan's summary", value: (r) => r.matchRate, appliesTo: is401k },
    { field: "matchUpToPct", label: "Match up to", screen: 2, where: "Your plan's summary", value: (r) => r.matchUpToPct, appliesTo: (r) => is401k(r) && r.matchRate !== 0 },
    // Roth IRA. Put in so far this year is recorded as a contribution (add form only).
    { field: "contributedThisYear", label: "Put in so far this year", screen: 2, ...optional, where: "Your IRA website", value: () => null, appliesTo: (r) => !is401k(r) },
    { field: "annualContribution", label: "Amount you plan to put in per year", screen: 2, value: (r) => r.annualContributionCents, appliesTo: (r) => !is401k(r) },
    { field: "goal", label: "Goal amount", screen: 3, ...optional, value: (r) => r.goalCents, appliesTo: (r) => !is401k(r) },
    { field: "goalDate", label: "Goal date", screen: 3, ...optional, value: (r) => r.goalDate, appliesTo: (r) => !is401k(r) },
    // Both
    { field: "institution", label: "Bank or company", screen: 3, ...optional, value: (r) => r.account.institution },
    { field: "expectedReturn", label: "Expected growth per year", screen: 3, ...optional, value: (r) => r.expectedReturn },
    { field: "rothPct", label: "% of pay you put in (Roth)", screen: 3, ...optional, value: (r) => r.rothPct, appliesTo: is401k },
    // 401(k) vesting: only matters when the employer puts money in.
    { field: "vestingSchedule", label: "Vesting schedule", screen: 4, where: "Your plan's summary, under 'Vesting'", value: (r) => r.vestingSchedule, appliesTo: (r) => is401k(r) && r.matchRate !== 0 },
    { field: "vestingYears", label: "Years until it's all yours", screen: 4, where: "Your plan's summary", value: (r) => r.vestingYears, appliesTo: (r) => is401k(r) && (r.vestingSchedule === "cliff" || r.vestingSchedule === "graded") },
    { field: "vestingStartDate", label: "Vesting counts from", screen: 4, where: "Usually your hire date", value: (r) => r.vestingStartDate, appliesTo: (r) => is401k(r) && (r.vestingSchedule === "cliff" || r.vestingSchedule === "graded") },
    { field: "employerBalance", label: "Employer money in the account", screen: 5, ...optional, where: "Your 401(k) website, under 'Sources'", value: (r) => r.employerBalanceCents, appliesTo: is401k },
    { field: "vestedPct", label: "Share that's yours now", screen: 5, ...optional, where: "Your 401(k) website", value: (r) => r.vestedPct, appliesTo: is401k },
  ]),

  // The common-bills checklist comes before these at step level; screen 1 is a bill's own first screen.
  recurring: define("recurring", "recurring", [
    { field: "name", label: "Name", screen: 1, ...identity, value: (b) => b.name },
    { field: "kind", label: "Type", screen: 1, ...identity, value: (b) => b.kind },
    { field: "amount", label: "Amount", screen: 1, skippable: false, planImpact: "high", where: "Your last bill or receipt", value: (b) => b.amountCents },
    { field: "frequency", label: "How often", screen: 1, ...identity, value: (b) => b.frequency },
    {
      field: "nextChargeOn",
      label: "Next charge date",
      screen: 2,
      skippable: false,
      planImpact: "high",
      where: "Your last bill or receipt",
      value: (b) => b.nextChargeOn,
      // Monthly (or more often) spending on a card is paid with the card, by its due date.
      appliesTo: (b, ctx) => !(b.paidWithAccountId != null && ctx.cardAccountIds.has(b.paidWithAccountId) && !NON_MONTHLY.includes(b.frequency)),
    },
    { field: "paidWithAccountId", label: "Paid with", screen: 2, value: (b) => b.paidWithAccountId },
    { field: "category", label: "Category", screen: 3, ...optional, value: (b) => b.category },
    { field: "currency", label: "Currency", screen: 3, ...optional, value: (b) => b.currency },
  ]),

  goal: define("goal", "goals", [
    { field: "name", label: "Goal", screen: 1, ...identity, value: (g) => g.name },
    // Goals get what's left over, so a missing target doesn't change what to pay.
    { field: "target", label: "Target", screen: 1, value: (g) => g.targetCents },
    { field: "targetDate", label: "Target date", screen: 1, value: (g) => g.targetDate },
    { field: "linkedAccountId", label: "Saved in account", screen: 2, ...optional, value: (g) => g.linkedAccountId },
    { field: "monthly", label: "Monthly contribution", screen: 2, ...optional, value: (g) => g.monthlyContributionCents },
  ]),
};

const NO_CONTEXT: FieldContext = { cardAccountIds: new Set() };

export function isFieldKind(v: unknown): v is FieldKind {
  return typeof v === "string" && (FIELD_KINDS as readonly string[]).includes(v);
}

/** A kind's fields, in wizard order within each screen. */
export function fieldsFor<K extends FieldKind>(kind: K): readonly SetupField<K>[] {
  return SETUP_FIELDS[kind];
}

export function findField<K extends FieldKind>(kind: K, field: string): SetupField<K> | undefined {
  return SETUP_FIELDS[kind].find((f) => f.field === field);
}

/** The id a record's skipped fields are stored under: a retirement account's account id, else the row id. */
export function recordIdOf<K extends FieldKind>(kind: K, r: FieldRecords[K]): number {
  return kind === "retirement" ? (r as FieldRecords["retirement"]).accountId : r.id;
}

/** A record's name as the setup lists show it. */
export function recordNameOf<K extends FieldKind>(kind: K, r: FieldRecords[K]): string {
  switch (kind) {
    case "housing":
      return (r as FieldRecords["housing"]).mode === "rent" ? "Rent" : "Home";
    case "card": {
      const c = r as FieldRecords["card"];
      return `${c.account.name} ••${c.last4}`;
    }
    case "loan":
    case "retirement":
      return (r as FieldRecords["loan" | "retirement"]).account.name;
    default:
      return (r as FieldRecords["account" | "income" | "recurring" | "goal"]).name;
  }
}

/** Key of a skipped field: `${kind}:${recordId}:${field}`. */
export const skipKey = (kind: FieldKind, recordId: number, field: string) => `${kind}:${recordId}:${field}`;

export const isBlank = (v: unknown) => v == null || v === "";

export function hasValue<K extends FieldKind>(f: SetupField<K>, r: FieldRecords[K]): boolean {
  return !isBlank(f.value(r));
}

export function applies<K extends FieldKind>(f: SetupField<K>, r: FieldRecords[K], ctx: FieldContext = NO_CONTEXT): boolean {
  return f.appliesTo ? f.appliesTo(r, ctx) : true;
}

/**
 * Fields of a record that are still to add: reminded, applying to this record, empty and not skipped.
 * `skipped` holds `skipKey`s (as `loadSkippedFields` returns them).
 */
export function missingFields<K extends FieldKind>(kind: K, r: FieldRecords[K], skipped: ReadonlySet<string>, ctx: FieldContext = NO_CONTEXT): SetupField<K>[] {
  const id = recordIdOf(kind, r);
  return fieldsFor(kind).filter((f) => f.remind && applies(f, r, ctx) && !hasValue(f, r) && !skipped.has(skipKey(kind, id, f.field)));
}
