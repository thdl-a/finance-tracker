/**
 * Puts logged changes into plain words for the History page: what was changed, and each value before and
 * after. Only fields listed in FIELDS are ever shown; everything else (ids, the bank's own ids, links
 * between records) is named in HIDDEN, and describe.test.ts checks that every column is in one or the other.
 */
import { CATEGORIES, categoryLabel } from "@/core/categories";
import { formatDate, formatDateTime } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { NOT_SPENDING } from "@/core/spending-analysis";

type Row = Record<string, unknown>;

export interface LoggedChange {
  tableName: string;
  rowPk: string;
  action: "insert" | "update" | "delete";
  before: Row | null;
  after: Row | null;
}

export interface ChangeLine {
  label: string;
  before: string | null;
  after: string | null;
}

export interface ChangeItem {
  /** What was changed: "Everyday Checking". */
  name: string;
  /** Which kind of thing it is: "Balance", "Bill". */
  kind: string;
  action: "added" | "changed" | "removed";
  lines: ChangeLine[];
}

/** Names for the ids a row points to, and what an account's balance was before a given one. */
export interface Lookup {
  account: (id: unknown) => string | null;
  card: (id: unknown) => string | null;
  loan: (id: unknown) => string | null;
  product: (id: unknown) => string | null;
  income: (id: unknown) => string | null;
  bill: (id: unknown) => string | null;
  /** The balance row this new one took over from. */
  previousBalance: (balance: Row) => Row | null;
}

type Format = (v: unknown, look: Lookup, row: Row) => string;
type Field = readonly [label: string, format?: Format];

const text: Format = (v) => String(v);
const money: Format = (v, _l, row) => formatMoney(Number(v), typeof row.currency === "string" ? row.currency : "USD");
const usd: Format = (v) => formatMoney(Number(v));
const pct: Format = (v) => formatPct(Number(v));
const date: Format = (v) => formatDate(String(v));
const yesNo: Format = (v) => (v ? "Yes" : "No");
const onOff: Format = (v) => (v ? "On" : "Off");
const category: Format = (v) => categoryLabel(String(v));
const account: Format = (v, look) => look.account(v) ?? "A deleted account";
const loan: Format = (v, look) => look.loan(v) ?? "A deleted loan";
const product: Format = (v, look) => look.product(v) ?? "A card no longer in the list";
const day: Format = (v) => `Day ${v}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const month: Format = (v) => MONTHS[Number(v) - 1] ?? String(v);
/** "income_driven" → "Income driven", for choices without wording of their own. */
const words = (v: unknown) => {
  const s = String(v).replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};
const pick =
  (labels: Record<string, string> = {}): Format =>
  (v) =>
    labels[String(v)] ?? words(v);

const FREQUENCY = pick({ weekly: "Weekly", biweekly: "Every 2 weeks", semimonthly: "Twice a month", monthly: "Monthly", quarterly: "Quarterly", semiannual: "Every 6 months", annual: "Yearly" });
const ACCOUNT_TYPE = pick({ hysa: "High-yield savings", hsa: "HSA", "401k": "401(k)", roth_ira: "Roth IRA" });
const FILING = pick({ married_joint: "Married, filing together", married_separate: "Married, filing separately", married_separate_apart: "Married, filing separately and living apart" });
const PROMO = pick({ intro_apr: "Intro rate", balance_transfer: "Balance transfer", deferred_interest: "Deferred interest", signup_bonus: "Sign-up bonus", activation: "Bonus category activation" });
const LIMIT_KIND = pick({
  "401k_employee": "401(k) limit",
  "401k_catchup": "401(k) extra from age 50",
  "401k_catchup_60_63": "401(k) extra, ages 60 to 63",
  ira: "IRA limit",
  ira_catchup: "IRA extra from age 50",
  hsa_self: "HSA limit, just you",
  hsa_family: "HSA limit, family",
});

interface TableWords {
  kind: string;
  /** What to call the row; falls back to `kind`. */
  name: (row: Row, look: Lookup) => string | null;
  fields: Record<string, Field>;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

export const FIELDS: Record<string, TableWords> = {
  accounts: {
    kind: "Account",
    name: (r) => str(r.name),
    fields: {
      name: ["Name"],
      type: ["Type", ACCOUNT_TYPE],
      institution: ["Bank or company"],
      annualRate: ["Yearly rate", pct],
      minBalanceCents: ["Minimum to keep", money],
      currency: ["Currency"],
      archived: ["Hidden", yesNo],
      notes: ["Note"],
    },
  },
  balance_snapshots: {
    kind: "Balance",
    name: (r, look) => look.account(r.accountId),
    fields: { balanceCents: ["Balance", usd], statementBalanceCents: ["Statement balance", usd], asOf: ["As of", date] },
  },
  card_products: {
    kind: "Card type",
    name: (r) => str(r.name),
    fields: {
      name: ["Name"],
      issuer: ["Bank"],
      network: ["Network", pick({ amex: "American Express", store: "Store card" })],
      annualFeeCents: ["Yearly fee", usd],
      rewardCurrency: ["Rewards", pick({ cash: "Cash back" })],
      centsPerPoint: ["Worth per point", (v) => `${v}¢`],
      baseRate: ["Rewards on everything else", pct],
      openToNewApplicants: ["Open to new applicants", yesNo],
      annualFeeNotes: ["Yearly fee note"],
      notes: ["Note"],
      rotating: ["Rotating categories", (v) => (v ? "Yes" : "No")],
      introOffers: ["Intro offers", (v) => (Array.isArray(v) ? String(v.length) : "None")],
    },
  },
  reward_rules: {
    kind: "Card rewards",
    name: (r, look) => look.product(r.cardProductId),
    fields: {
      category: ["Category", category],
      eligibleCategories: ["Categories", (v) => (Array.isArray(v) ? v.map((c) => categoryLabel(String(c))).join(", ") : String(v))],
      rate: ["Rate", pct],
      capCents: ["Spending cap", usd],
      capPeriod: ["Cap resets", pick({ month: "Every month", quarter: "Every quarter", year: "Every year", billing_cycle: "Every statement" })],
      startsOn: ["Starts", date],
      endsOn: ["Ends", date],
      requiresActivation: ["Needs activating", yesNo],
      activationOpensOn: ["Activate from", date],
      activateBy: ["Activate by", date],
      notes: ["Note"],
    },
  },
  credit_cards: {
    kind: "Card",
    name: (r, look) => look.account(r.accountId),
    fields: {
      cardProductId: ["Card type", product],
      last4: ["Last 4 digits"],
      creditLimitCents: ["Credit limit", usd],
      apr: ["Interest rate (APR)", pct],
      statementDay: ["Statement closes", day],
      dueDay: ["Payment due", day],
      minPaymentCents: ["Minimum payment", usd],
      autopay: ["Autopay", onOff],
      openedOn: ["Opened", date],
      statementBalanceCents: ["Statement balance", usd],
      statementDate: ["Statement date", date],
      statementFeesCents: ["Fees on the statement", usd],
      payStrategy: ["How you pay", pick({ auto: "Automatic", statement_full: "Statement balance in full", minimum: "Minimum due" })],
      extraPaymentCents: ["Extra payment", usd],
      extraPaymentUntil: ["Extra payment is for", date],
      extraPaymentFrom: ["Extra payment starts", date],
      annualFeeMonth: ["Yearly fee month", month],
      annualFeeCents: ["Yearly fee", usd],
      rewardsBalance: ["Rewards balance", (v) => Number(v).toLocaleString("en-US")],
      rewardsAsOf: ["Rewards as of", date],
    },
  },
  card_promotions: {
    kind: "Card offer",
    name: (r, look) => look.card(r.creditCardId),
    fields: {
      kind: ["Offer", PROMO],
      description: ["Description"],
      promoApr: ["Special rate", pct],
      balanceCents: ["Owed on this offer", usd],
      setAsideCents: ["Set aside to pay it off", usd],
      feeCents: ["Transfer fee", usd],
      originalAmountCents: ["Amount financed", usd],
      purchasedOn: ["Bought", date],
      retroApr: ["Rate charged back if not paid in time", pct],
      spendTargetCents: ["Spend to earn it", usd],
      spendProgressCents: ["Spent so far", usd],
      bonusValueCents: ["Bonus", usd],
      activated: ["Activated", yesNo],
      activatedOn: ["Activated on", date],
      startsOn: ["Starts", date],
      endsOn: ["Ends", date],
      completed: ["Done", yesNo],
    },
  },
  loans: {
    kind: "Loan",
    name: (r, look) => look.account(r.accountId),
    fields: {
      loanType: ["Type", pick()],
      rate: ["Interest rate", pct],
      monthlyPaymentCents: ["Monthly payment", usd],
      extraPaymentCents: ["Extra each month", usd],
      dueDay: ["Payment due", day],
      originalPrincipalCents: ["Amount borrowed", usd],
      termMonths: ["Months left", text],
      startDate: ["Started", date],
      studentLoanKind: ["Federal or private", pick()],
      repaymentPlan: ["Repayment plan", pick({ income_driven: "Income-driven" })],
      rateType: ["Rate type", pick({ variable: "Can change" })],
      pursuingPslf: ["Public service loan forgiveness", yesNo],
      federalLoanType: ["Federal loan type", pick({ plus: "PLUS" })],
    },
  },
  income_sources: {
    kind: "Income",
    name: (r) => str(r.name),
    fields: {
      name: ["Name"],
      kind: ["Type", pick()],
      grossAnnualCents: ["Yearly pay before taxes", usd],
      payFrequency: ["Paid", FREQUENCY],
      nextPayday: ["Next payday", date],
      payLagDays: ["Days between the pay period and payday", text],
      netPerPaycheckCents: ["Take-home per paycheck", usd],
      pretax401kCents: ["401(k) before tax", usd],
      roth401kCents: ["Roth 401(k)", usd],
      healthCents: ["Health insurance", usd],
      hsaFsaCents: ["HSA / FSA", usd],
      taxesCents: ["Taxes", usd],
      otherDeductionsCents: ["Other deductions", usd],
      depositAccountId: ["Deposited into", account],
      deposit2AccountId: ["Second account", account],
      deposit2AmountCents: ["Amount to the second account", usd],
      deposit2Pct: ["Share to the second account", pct],
      deposit3AccountId: ["Third account", account],
      deposit3AmountCents: ["Amount to the third account", usd],
      deposit3Pct: ["Share to the third account", pct],
      active: ["Counted in your plan", yesNo],
      startDate: ["First day of work", date],
      paydayShift: ["Payday on a weekend or holiday", pick({ before: "Paid the business day before", after: "Paid the business day after", none: "Paid that day anyway" })],
      irregular: ["Changes from paycheck to paycheck", yesNo],
    },
  },
  income_changes: {
    kind: "Pay change",
    name: (r, look) => look.income(r.incomeSourceId),
    fields: { effectiveOn: ["From payday", date], netPerPaycheckCents: ["Take-home per paycheck", usd], grossAnnualCents: ["Yearly pay before taxes", usd], note: ["Note"] },
  },
  paycheck_adjustments: {
    kind: "One-time paycheck amount",
    name: (r, look) => look.income(r.incomeSourceId),
    fields: { payDate: ["Payday", date], netCents: ["Take-home", usd], note: ["Note"] },
  },
  paychecks: {
    kind: "Paycheck",
    name: (r, look) => look.income(r.incomeSourceId),
    fields: {
      payDate: ["Payday", date],
      grossCents: ["Before taxes", usd],
      netCents: ["Take-home", usd],
      pretax401kCents: ["401(k) before tax", usd],
      roth401kCents: ["Roth 401(k)", usd],
      employerMatchCents: ["Employer match", usd],
      taxesCents: ["Taxes", usd],
      otherDeductionsCents: ["Other deductions", usd],
    },
  },
  retirement_settings: {
    kind: "Retirement account",
    name: (r, look) => look.account(r.accountId),
    fields: {
      traditionalPct: ["Share of pay you put in", pct],
      rothPct: ["Share of pay you put in (Roth)", pct],
      matchRate: ["Employer match", pct],
      matchUpToPct: ["Matched up to this share of pay", pct],
      annualContributionCents: ["Planned per year", usd],
      contributedThisYearCents: ["Put in this year", usd],
      goalCents: ["Goal", usd],
      goalDate: ["Goal date", date],
      expectedReturn: ["Expected growth per year", pct],
      vestedPct: ["Employer money that's yours now", pct],
      vestingSchedule: ["Employer money becomes yours", pick({ immediate: "Right away", cliff: "All at once", graded: "A bit each year" })],
      vestingYears: ["Years until it's all yours", text],
      vestingStartDate: ["Counted from", date],
      employerBalanceCents: ["Employer money in the account", usd],
    },
  },
  ira_contributions: {
    kind: "IRA contribution",
    name: (r, look) => look.account(r.accountId),
    fields: { amountCents: ["Amount", usd], date: ["Date", date], taxYear: ["For tax year", text], note: ["Note"] },
  },
  yearly_limits: { kind: "Yearly limit", name: (r, look) => LIMIT_KIND(r.kind, look, r), fields: { year: ["Year", text], kind: ["Limit", LIMIT_KIND], amountCents: ["Amount", usd] } },
  savings_goals: {
    kind: "Goal",
    name: (r) => str(r.name),
    fields: {
      name: ["Name"],
      targetCents: ["Target", usd],
      targetDate: ["Target date", date],
      linkedAccountId: ["Kept in", account],
      monthlyContributionCents: ["Each month", usd],
      priority: ["Priority", text],
    },
  },
  recurring_expenses: {
    kind: "Bill",
    name: (r) => str(r.name),
    fields: {
      name: ["Name"],
      kind: ["Type", pick()],
      amountCents: ["Amount", money],
      currency: ["Currency"],
      frequency: ["How often", FREQUENCY],
      nextChargeOn: ["Next charge", date],
      paidWithAccountId: ["Paid with", account],
      category: ["Category", category],
      active: ["In your plan", (v) => (v ? "Yes" : "No, paused")],
    },
  },
  transactions: {
    kind: "Transaction",
    name: (r) => str(r.merchant) ?? str(r.description) ?? categoryLabel(String(r.category)),
    fields: {
      amountCents: ["Amount", money],
      date: ["Date", date],
      category: ["Category", category],
      accountId: ["Account", account],
      isTransfer: ["Transfer, not spending", yesNo],
      currency: ["Currency"],
      merchant: ["Merchant"],
      description: ["Description"],
      notes: ["Note"],
    },
  },
  payments: {
    kind: "Payment",
    name: (r, look) => look.card(r.creditCardId) ?? look.loan(r.loanId) ?? look.bill(r.recurringExpenseId),
    fields: { amountCents: ["Amount", usd], paidOn: ["Paid on", date], dueOn: ["For the payment due", date], fromAccountId: ["Paid from", account] },
  },
  app_settings: { kind: "Setting", name: () => null, fields: {} }, // values are JSON: see settingLines
  skipped_fields: { kind: "Setup question", name: () => "Skipped in Setup", fields: {} },
  housing: {
    kind: "Home",
    name: () => "Home",
    fields: {
      mode: ["Rent or own", pick()],
      monthlyRentCents: ["Monthly rent", usd],
      rentersInsuranceMonthlyCents: ["Renter's insurance a month", usd],
      leaseEndsOn: ["Lease ends", date],
      paidWithAccountId: ["Rent paid with", account],
      mortgageLoanId: ["Mortgage", loan],
      escrowMonthlyCents: ["Escrow a month", usd],
      propertyTaxAnnualCents: ["Property tax a year", usd],
      homeInsuranceAnnualCents: ["Home insurance a year", usd],
      hoaMonthlyCents: ["HOA fees a month", usd],
      homeValueAccountId: ["Home value", account],
    },
  },
  category_budgets: {
    kind: "Spending limit",
    name: (r) => categoryLabel(String(r.category)),
    fields: { category: ["Category", category], monthlyLimitCents: ["Monthly limit", usd], active: ["In use", yesNo] },
  },
  roth_eligibility: { kind: "Roth IRA eligibility", name: (r) => str(String(r.year)), fields: { year: ["Year", text], filingStatus: ["Filing status", FILING], magiCents: ["Estimated income (MAGI)", usd] } },
  roth_phaseouts: {
    kind: "Roth IRA income range",
    name: (r, look) => `${r.year}, ${FILING(r.filingStatus, look, r)}`,
    fields: { year: ["Year", text], filingStatus: ["Filing status", FILING], lowerCents: ["From", usd], upperCents: ["To", usd] },
  },
  credit_scores: {
    kind: "Credit score",
    name: (r) => (str(r.checkedOn) ? formatDate(String(r.checkedOn)) : null),
    fields: { score: ["Score", text], checkedOn: ["Checked on", date], bureau: ["Bureau", pick({ transunion: "TransUnion" })], model: ["Type", pick({ fico: "FICO", vantage: "VantageScore" })], source: ["Seen on"] },
  },
  sync_links: {
    kind: "Bank sync",
    name: (r, look) => look.account(r.accountId),
    fields: {
      remoteName: ["Bank's name for it"],
      remoteOrg: ["Bank"],
      flipSign: ["Signs flipped", yesNo],
      syncTransactions: ["Brings in transactions", yesNo],
      transactionsFrom: ["Transactions from", date],
      lastSyncedAt: ["Last synced", (v) => formatDateTime(String(v))],
    },
  },
};

/** Columns that are never shown: ids, the bank's own ids, and bookkeeping that means nothing on its own. */
const SHARED_HIDDEN = ["id", "createdAt"];
export const HIDDEN: Record<string, string[]> = {
  accounts: ["isLiability"],
  balance_snapshots: ["accountId", "paymentId", "source"],
  card_products: ["slug", "source", "verifiedAt", "confidence", "sourceUrl"],
  reward_rules: ["cardProductId", "kind", "capGroup", "activationRetroactive", "source", "verifiedAt"],
  credit_cards: ["accountId"],
  card_promotions: ["creditCardId", "rewardRuleId"],
  loans: ["accountId"],
  income_changes: ["incomeSourceId"],
  paycheck_adjustments: ["incomeSourceId"],
  paychecks: ["incomeSourceId"],
  retirement_settings: ["accountId"],
  ira_contributions: ["accountId"],
  transactions: ["amountUsdCents", "fxRate", "rawCategory", "source", "externalId"],
  payments: ["kind", "creditCardId", "loanId", "recurringExpenseId"],
  app_settings: ["key", "value"],
  skipped_fields: ["kind", "recordId", "field"],
  sync_links: ["accountId", "provider", "remoteAccountId"],
};
export const isHidden = (table: string, column: string) => SHARED_HIDDEN.includes(column) || (HIDDEN[table] ?? []).includes(column);

const isEmpty = (v: unknown) => v == null || v === "";
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Not worth a line when something is added or removed: a "No", or the usual currency. */
const isUsual = (column: string, v: unknown) => v === false || (column === "currency" && v === "USD") || (column === "active" && v === true);

/** One logged change in plain words. */
export function describeChange(c: LoggedChange, look: Lookup): ChangeItem {
  const row = c.after ?? c.before ?? {};
  const action = c.action === "insert" ? "added" : c.action === "delete" ? "removed" : "changed";
  if (c.tableName === "app_settings") return describeSetting(c);
  const words_ = FIELDS[c.tableName];
  if (!words_) return { name: "Something else", kind: "Change", action, lines: [] };
  const name = words_.name(row, look) ?? words_.kind;

  // A new balance is added on top of the old one, so show it as the change it is.
  const previous = c.tableName === "balance_snapshots" && c.action === "insert" ? look.previousBalance(row) : null;
  const before = c.before ?? previous;

  const lines: ChangeLine[] = [];
  for (const [column, [label, format = text]] of Object.entries(words_.fields)) {
    const b = before?.[column];
    const a = c.after?.[column];
    const show = (v: unknown, r: Row | null) => (isEmpty(v) ? null : format(v, look, r ?? {}));
    if (before && c.after) {
      if (same(b, a) && !(previous && column === "balanceCents")) continue;
      if (isEmpty(b) && isEmpty(a)) continue;
      lines.push({ label, before: show(b, before), after: show(a, c.after) });
    } else {
      const v = before ? b : a;
      // The name is already the title.
      if (isEmpty(v) || isUsual(column, v) || ["name", "merchant"].includes(column) || (column === "description" && v === name)) continue;
      lines.push({ label, before: before ? show(v, before) : null, after: before ? null : show(v, c.after) });
    }
  }
  return { name, kind: words_.kind, action: previous ? "changed" : action, lines };
}

// ---------------------------------------------------------------- settings kept as JSON

const parse = (row: Row | null): unknown => {
  try {
    return typeof row?.value === "string" ? JSON.parse(row.value) : null;
  } catch {
    return null;
  }
};
const record = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const months = (v: unknown) => `${v} month${v === 1 ? "" : "s"}`;

/** The settings whose values can be shown, by key. A key that isn't here is only named "Setting", never its value. */
const SETTINGS: Record<string, { name: string; lines: (before: unknown, after: unknown) => ChangeLine[] }> = {
  "plan.settings": {
    name: "Plan settings",
    lines: (b, a) =>
      fieldLines(record(b), record(a), {
        expectedReturn: ["Expected growth per year", (v) => formatPct(Number(v))],
        cushionMonths: ["Months to keep in checking", months],
        emergencyMonths: ["Emergency fund", months],
        savingsRate: ["Savings interest rate", (v) => formatPct(Number(v))],
        retirementPct: ["Share of pay for retirement", (v) => formatPct(Number(v))],
        spendingMonthlyCents: ["Everyday spending a month", (v) => formatMoney(Number(v))],
      }),
  },
  "hsa.settings": {
    name: "HSA settings",
    lines: (b, a) => [
      ...fieldLines(record(b), record(a), { coverage: ["Coverage", (v) => (v === "family" ? "Family" : "Just you")] }),
      ...keyLines(record(record(b).contributed), record(record(a).contributed), (year) => `Put in for ${year}`, (v) => formatMoney(Number(v))),
    ],
  },
  "spending.merchantRules": {
    name: "Store categories",
    lines: (b, a) => keyLines(record(b), record(a), (store) => store, (v) => (v === NOT_SPENDING ? "Not spending" : String(v) in CATEGORIES ? categoryLabel(String(v)) : words(v))),
  },
  "spending.planOverrides": {
    name: "Your own spending amounts",
    lines: (b, a) => {
      const all = [...new Set([...Object.keys(record(b)), ...Object.keys(record(a))])];
      return all.flatMap((id) => keyLines(record(record(b)[id]), record(record(a)[id]), (c) => (c === "irregular" ? "Irregular" : categoryLabel(c)), (v) => `${formatMoney(Number(v))} a month`));
    },
  },
  "spending.oneOffs": { name: "One-off purchases", lines: (b, a) => countLine("Purchases you decided on", b, a) },
  "spending.rowChoices": { name: "What counts as spending", lines: (b, a) => countLine("Transactions you decided on", b, a) },
  "setup.skipped": { name: "Setup steps that don't apply", lines: (b, a) => listLine("Steps", b, a) },
  "setup.skippedBills": { name: "Bills that don't apply", lines: (b, a) => listLine("Bills", b, a) },
};

function describeSetting(c: LoggedChange): ChangeItem {
  const setting = SETTINGS[String((c.after ?? c.before)?.key)];
  return { name: setting?.name ?? "Setting", kind: "Setting", action: "changed", lines: setting ? setting.lines(parse(c.before), parse(c.after)) : [] };
}

function fieldLines(b: Row, a: Row, fields: Record<string, [string, (v: unknown) => string]>): ChangeLine[] {
  return Object.entries(fields)
    .filter(([k]) => !same(b[k], a[k]))
    .map(([k, [label, f]]) => ({ label, before: b[k] == null ? null : f(b[k]), after: a[k] == null ? null : f(a[k]) }));
}

function keyLines(b: Row, a: Row, label: (key: string) => string, f: (v: unknown) => string): ChangeLine[] {
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => !same(b[k], a[k]))
    .map((k) => ({ label: label(k), before: b[k] == null ? null : f(b[k]), after: a[k] == null ? null : f(a[k]) }));
}

const countLine = (label: string, b: unknown, a: unknown): ChangeLine[] => [{ label, before: String(Object.keys(record(b)).length), after: String(Object.keys(record(a)).length) }];
const listLine = (label: string, b: unknown, a: unknown): ChangeLine[] => {
  const show = (v: unknown) => (Array.isArray(v) && v.length ? v.map(words).join(", ") : "None");
  return [{ label, before: show(b), after: show(a) }];
};
