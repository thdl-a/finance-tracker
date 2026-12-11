/**
 * FormData parsing for server actions, with error messages a non-technical person can act on:
 * every message names the field (as labelled on screen) and says how to fix it.
 */
import { unstable_rethrow } from "next/navigation";
import { ZodError } from "zod";
import { toCents } from "@/core/money";

/**
 * An input problem whose message is ready to show as-is. `field` is the form field's name, so the
 * form can outline that field and move the cursor to it.
 */
export class FieldError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
  }
}

/** On-screen labels, keyed by both form field names and schema keys. */
const LABELS: Record<string, string> = {
  // form field names
  name: "Name",
  gross: "Yearly pay before taxes",
  net: "Take-home pay per paycheck",
  pretax401k: "401(k) before tax",
  roth401k: "Roth 401(k)",
  health: "Health / dental / vision",
  hsaFsa: "Health savings (HSA/FSA)",
  taxes: "Taxes",
  otherDeductions: "Other deductions",
  balance: "Current balance",
  statementBalance: "Statement balance",
  statementFees: "Fees on last statement",
  limit: "Credit limit",
  apr: "Interest rate (APR)",
  apy: "Interest or growth rate",
  minPayment: "Minimum payment",
  promoApr: "Special rate",
  promoBalance: "Amount at the special rate",
  promoFee: "Transfer fee",
  promoOriginal: "Original purchase amount",
  promoRetroApr: "Interest rate charged if not paid in time",
  payment: "Monthly payment",
  extra: "Extra payment per month",
  target: "Target amount",
  monthly: "Monthly contribution",
  amount: "Amount",
  contributedThisYear: "Put in so far this year",
  annualContribution: "Planned yearly contribution",
  goal: "Goal amount",
  traditionalPct: "Your before-tax contribution",
  rothPct: "Your Roth contribution",
  matchRate: "Employer match",
  matchUpToPct: "Match up to",
  expectedReturn: "Expected growth per year",
  rent: "Monthly rent",
  rentersInsurance: "Renters insurance",
  mortgageBalance: "Mortgage balance",
  mortgageRate: "Mortgage interest rate",
  mortgagePayment: "Monthly mortgage payment",
  escrow: "Escrow",
  propertyTax: "Property tax",
  homeInsurance: "Home insurance",
  hoa: "HOA / condo fees",
  homeValue: "Home value",
  minBalance: "Minimum balance to avoid fees",
  startDate: "Job start date",
  depositAccountId: "Deposited into",
  deposit2Account: "Second account",
  deposit2Value: "Amount to the second account",
  deposit3Account: "Third account",
  deposit3Value: "Amount to the third account",
  incomeSourceId: "Income",
  netCents: "Take-home this payday",
  minBalanceCents: "Minimum balance to avoid fees",
  cushionMonths: "Months of expenses to keep in checking",
  savingsRate: "Interest your savings account pays",
  retirementPct: "Save for retirement",
  emergencyMonths: "Months of expenses in your emergency fund",
  spendingMonthly: "Everyday spending per month",
  spendingMonthlyCents: "Everyday spending per month",
  fee: "Transfer fee",
  original: "Original purchase amount",
  spendTarget: "Spend required",
  bonusValue: "Bonus value",
  spent: "Spent so far",
  owed: "Amount owed",
  magi: "Estimated yearly income for taxes (MAGI)",
  filingStatus: "Tax filing status",
  taxYear: "Tax year",
  // schema keys
  netPerPaycheckCents: "Take-home pay per paycheck",
  grossAnnualCents: "Yearly pay before taxes",
  balanceCents: "Current balance",
  statementBalanceCents: "Statement balance",
  statementFeesCents: "Fees on last statement",
  creditLimitCents: "Credit limit",
  rate: "Interest rate",
  monthlyPaymentCents: "Monthly payment",
  extraPaymentCents: "Extra payment per month",
  amountCents: "Amount",
  targetCents: "Target amount",
  monthlyRentCents: "Monthly rent",
  monthlyContributionCents: "Monthly contribution",
  last4: "Last 4 digits",
  statementDay: "Day your statement closes",
  dueDay: "Payment due day",
  termMonths: "Months left",
  endsOn: "End date",
  purchasedOn: "Purchase date",
  nextPayday: "Next payday",
  nextChargeOn: "Next charge",
  targetDate: "Target date",
  goalDate: "Goal date",
  leaseEndsOn: "Lease end date",
  date: "Date",
  accountId: "Paid with",
  category: "Category",
  retroApr: "Interest rate charged if not paid in time",
  feeCents: "Transfer fee",
  originalAmountCents: "Original purchase amount",
  payLagDays: "When you're paid",
  monthlyLimitCents: "Monthly limit",
  openedOn: "Card opened on",
  annualFee: "Yearly fee",
  annualFeeCents: "Yearly fee",
  annualFeeMonth: "Month the yearly fee is charged",
  vestingYears: "Years until it's all yours",
  vestingStartDate: "Vesting start date",
  employerBalance: "Employer money in the account",
  employerBalanceCents: "Employer money in the account",
  vestedPct: "Share of employer money that's yours",
  effectiveOn: "First paycheck with the new amount",
  rewardsBalance: "Rewards balance",
  rewardsCash: "Cash back balance",
  score: "Score",
  checkedOn: "Date checked",
  paidOn: "Date paid",
  fromAccountId: "Paid from",
};

const RATE_KEYS = new Set(["expectedReturn", "apr", "rate", "promoApr", "retroApr", "annualRate", "apy", "traditionalPct", "rothPct", "matchUpToPct", "expectedReturn", "vestedPct", "savingsRate", "retirementPct"]);
const DAY_KEYS = new Set(["statementDay", "dueDay"]);

const label = (key: string) => LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/Cents$/, "").replace(/^./, (c) => c.toUpperCase());

export const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

/** Dollars → cents; blank → null; anything unreadable → a message naming the field. */
export const money = (fd: FormData, k: string) => {
  const v = s(fd, k);
  if (v === null) return null;
  try {
    return toCents(v);
  } catch {
    throw new FieldError(`${label(k)}: enter a dollar amount, like 1250.00.`, k);
  }
};

/** Percent → decimal (24.99 → 0.2499); blank → null. */
export const pct = (fd: FormData, k: string) => {
  const v = s(fd, k);
  if (v === null) return null;
  const n = Number(v.replace(/%$/, ""));
  if (!Number.isFinite(n)) throw new FieldError(`${label(k)}: enter a percentage, like 24.99.`, k);
  // Rounded so 5.05 is stored as 0.0505, not 0.050499999999999996 (saving a form again leaves it as is).
  return Number((n / 100).toFixed(10));
};

export const int = (fd: FormData, k: string) => {
  const v = s(fd, k);
  if (v === null) return null;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new FieldError(`${label(k)}: enter a whole number.`, k);
  return n;
};

export const bool = (fd: FormData, k: string) => fd.get(k) === "on";

/** A value the user must fill in. `k` is the form field name, used for the message. */
export function required<T>(value: T | null, k: string): T {
  if (value === null || value === undefined) throw new FieldError(`Please fill in ${label(k)}.`, k);
  return value;
}

function issueMessage(i: ZodError["issues"][number]): string {
  const keys = i.path.filter((p): p is string => typeof p === "string");
  const key = keys[keys.length - 1] ?? "";
  const where = i.path.includes("promotions") ? "Special rate: " : "";
  const name = key ? label(key) : "This field";
  const raw = i as unknown as { origin?: string; minimum?: number | bigint; maximum?: number | bigint; format?: string; expected?: string };
  let msg: string;
  switch (i.code) {
    case "too_small":
      if (raw.origin === "string") msg = `Please fill in ${name}.`;
      else if (DAY_KEYS.has(key)) msg = `${name} must be a day from 1 to 31.`;
      else if (Number(raw.minimum) === 0) msg = `${name} can't be negative.`;
      else msg = `${name} must be at least ${raw.minimum}.`;
      break;
    case "too_big":
      if (RATE_KEYS.has(key)) msg = `${name} must be between 0% and ${+(Number(raw.maximum ?? 1) * 100).toFixed(2)}%.`;
      else if (DAY_KEYS.has(key)) msg = `${name} must be a day from 1 to 31.`;
      else if (raw.origin === "string") msg = `${name} is too long (${raw.maximum} characters at most).`;
      else msg = `${name} must be at most ${raw.maximum}.`;
      break;
    case "invalid_format":
      msg = /date|On$|Date$|day$/i.test(key) ? `${name}: pick the month, day and year.` : `${name}: ${i.message}`;
      break;
    case "invalid_type":
      msg = `Please fill in ${name}.`;
      break;
    case "invalid_value":
      msg = `Choose an option for ${name}.`;
      break;
    case "custom":
      msg = i.message; // our own refine() messages are already written for people
      break;
    default:
      msg = `${name}: ${i.message}`;
  }
  return where + msg;
}

/** Any error from an action → one or more plain sentences. */
export function friendlyError(err: unknown): string {
  if (err instanceof ZodError) return [...new Set(err.issues.map(issueMessage))].join(" ");
  if (err instanceof Error) return err.message;
  return "Something went wrong. Please try again.";
}

/**
 * Form field names that may hold the problem, most likely first. A schema key (e.g.
 * `netPerPaycheckCents`) is also matched to the form fields shown with the same label (`net`), and a
 * special-rate key to its `promo…` field. The form uses the first name it actually has.
 */
export function errorFields(err: unknown): string[] {
  if (err instanceof FieldError) return err.field ? [err.field] : [];
  if (!(err instanceof ZodError)) return [];
  const out: string[] = [];
  for (const i of err.issues) {
    const keys = i.path.filter((p): p is string => typeof p === "string");
    const key = keys[keys.length - 1];
    if (!key) continue;
    const candidates = [key];
    if (i.path.includes("promotions")) candidates.unshift(`promo${key.replace(/Cents$/, "").replace(/^./, (c) => c.toUpperCase())}`);
    const name = LABELS[key];
    if (name) for (const [k, l] of Object.entries(LABELS)) if (l === name && k !== key) candidates.push(k);
    for (const c of candidates) if (!out.includes(c)) out.push(c);
  }
  return out;
}

export type ActionResult = { error?: string; ok?: string; fields?: string[] };

/** What a delete action returns: the history entry to undo and the toast's sentence, or an error. */
export async function deleted(message: string, fn: () => Promise<{ batchId: number }>): Promise<{ batchId: number; message: string } | { error: string }> {
  try {
    const { batchId } = await fn();
    if (!batchId) return { error: "That isn't there anymore. Refresh the page to see the latest." };
    return { batchId, message };
  } catch (err) {
    return { error: friendlyError(err) };
  }
}

/** What a form action returns when it fails: the message, and which fields to outline. */
export function failure(err: unknown): ActionResult {
  // A redirect (e.g. to sign-in) or other Next.js control flow is not an error to show in the form.
  unstable_rethrow(err);
  const fields = errorFields(err);
  return fields.length ? { error: friendlyError(err), fields } : { error: friendlyError(err) };
}
