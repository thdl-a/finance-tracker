/**
 * Database schema (SQLite via libSQL + Drizzle).
 *
 * Conventions:
 *  - Money is stored as INTEGER cents (`*_cents`). Never floats.
 *  - Rates (APR, APY, return, reward rate) are stored as REAL decimals: 0.2499 = 24.99%.
 *  - Dates are ISO strings: `YYYY-MM-DD` for calendar dates, full ISO for timestamps.
 *  - Balances are never overwritten: every update appends a `balance_snapshots` row.
 *    "Current balance" = latest snapshot. Everything else is derived in `src/core`.
 *  - Card data is limited to issuer/product/network/last4. Never full PANs or CVVs.
 */
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

const id = () => integer("id").primaryKey({ autoIncrement: true });
const createdAt = () =>
  text("created_at")
    .notNull()
    .default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);

export const ACCOUNT_TYPES = [
  "checking",
  "savings",
  "hysa",
  "brokerage",
  "hsa",
  "401k",
  "roth_ira",
  "credit_card",
  "loan",
  "asset", // car, home value, etc.
] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const FREQUENCIES = ["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "semiannual", "annual"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export const CURRENCIES = ["USD", "CAD", "GBP", "EUR"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const OFFER_SOURCES = ["catalog", "ai", "manual"] as const;

// ---------------------------------------------------------------- accounts

export const accounts = sqliteTable("accounts", {
  id: id(),
  name: text("name").notNull(),
  type: text("type", { enum: ACCOUNT_TYPES }).notNull(),
  institution: text("institution"),
  /** Liabilities (credit cards, loans) store positive balances = amount owed. */
  isLiability: integer("is_liability", { mode: "boolean" }).notNull().default(false),
  /** APY for savings, expected annual return for investments. */
  annualRate: real("annual_rate"),
  /** Bank accounts: balance to keep to avoid a monthly fee (e.g. $250), if the bank requires one. */
  minBalanceCents: integer("min_balance_cents"),
  currency: text("currency", { enum: CURRENCIES }).notNull().default("USD"),
  archived: integer("archived", { mode: "boolean" }).notNull().default(false),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const balanceSnapshots = sqliteTable(
  "balance_snapshots",
  {
    id: id(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    asOf: text("as_of").notNull(), // YYYY-MM-DD
    balanceCents: integer("balance_cents").notNull(),
    /** For credit cards: statement balance, if known (balanceCents = current balance). */
    statementBalanceCents: integer("statement_balance_cents"),
    /** Set when the app wrote this balance for a payment marked paid (not one the user entered). */
    paymentId: integer("payment_id").references((): AnySQLiteColumn => payments.id, { onDelete: "set null" }),
    /** "sync" when bank sync (SimpleFIN) wrote it; null when you entered it or Mark paid did (see paymentId). */
    source: text("source", { enum: ["sync"] }),
    createdAt: createdAt(),
  },
  (t) => [index("balance_snapshots_account_date").on(t.accountId, t.asOf)],
);

// ---------------------------------------------------------------- card catalog

export const cardProducts = sqliteTable(
  "card_products",
  {
    id: id(),
    /** Stable key from data/catalog, e.g. "chase-freedom-flex". Null for user-created. */
    slug: text("slug"),
    issuer: text("issuer").notNull(),
    name: text("name").notNull(),
    /** "store" = closed-loop store card (e.g. My Best Buy), not on a payment network. */
    network: text("network", { enum: ["visa", "mastercard", "amex", "discover", "store"] }).notNull(),
    annualFeeCents: integer("annual_fee_cents").notNull().default(0),
    rewardCurrency: text("reward_currency", { enum: ["cash", "points", "miles"] }).notNull().default("cash"),
    /** Value of one point/mile in cents (cash back = 1). */
    centsPerPoint: real("cents_per_point").notNull().default(1),
    /** Default reward rate on everything not covered by a rule (0.01 = 1%). */
    baseRate: real("base_rate").notNull().default(0.01),
    source: text("source", { enum: OFFER_SOURCES }).notNull().default("manual"),
    verifiedAt: text("verified_at"),
    confidence: text("confidence", { enum: ["verified", "likely", "uncertain"] }),
    sourceUrl: text("source_url"),
    openToNewApplicants: integer("open_to_new_applicants", { mode: "boolean" }),
    /** Rotating program template (quarterly categories are added as `rotating` reward rules). */
    rotating: text("rotating", { mode: "json" }).$type<{
      rate: number;
      capCents?: number;
      capPeriod?: "month" | "quarter" | "year" | "billing_cycle";
      requiresActivation: boolean;
      activationRetroactive?: boolean;
      capGroup?: string;
      notes?: string;
      /** The card company's page for turning on the bonus each quarter. */
      activationUrl?: string;
    }>(),
    introOffers: text("intro_offers", { mode: "json" }).$type<
      { kind: "intro_apr" | "balance_transfer"; promoApr: number; months: number; feePct?: number; notes?: string }[]
    >(),
    annualFeeNotes: text("annual_fee_notes"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("card_products_slug").on(t.slug)],
);

export const CAP_PERIODS = ["month", "quarter", "year", "billing_cycle"] as const;

/**
 * Reward rules.
 *  - fixed: a category always earns `rate` (optionally capped).
 *  - rotating: a dated quarter (startsOn/endsOn) that usually requires activation.
 *  - top_category: earns `rate` on whichever of `eligibleCategories` has the most spend (Citi Custom Cash).
 * Rules sharing a `capGroup` share one cap (e.g. Citi Dividend's annual cap across quarters).
 */
export const rewardRules = sqliteTable("reward_rules", {
  id: id(),
  cardProductId: integer("card_product_id")
    .notNull()
    .references(() => cardProducts.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["fixed", "rotating", "top_category"] }).notNull().default("fixed"),
  category: text("category").notNull(), // reward category key, see src/core/categories.ts
  /** JSON array of category keys, for top_category rules. */
  eligibleCategories: text("eligible_categories", { mode: "json" }).$type<string[]>(),
  rate: real("rate").notNull(), // 0.05 = 5%
  capCents: integer("cap_cents"), // spend cap at `rate`; above cap earns baseRate
  capPeriod: text("cap_period", { enum: CAP_PERIODS }),
  capGroup: text("cap_group"),
  startsOn: text("starts_on"),
  endsOn: text("ends_on"),
  requiresActivation: integer("requires_activation", { mode: "boolean" }).notNull().default(false),
  /** Rotating quarters: issuer's activation window. */
  activationOpensOn: text("activation_opens_on"),
  activateBy: text("activate_by"),
  /** true (Chase): activating any time before the deadline counts for the whole quarter.
   *  false (Discover): the bonus applies only to purchases from the activation date on. */
  activationRetroactive: integer("activation_retroactive", { mode: "boolean" }).notNull().default(true),
  notes: text("notes"),
  source: text("source", { enum: OFFER_SOURCES }).notNull().default("manual"),
  verifiedAt: text("verified_at"),
});

// ---------------------------------------------------------------- user's cards

/** auto: the minimum while a 0% rate runs, else the full statement balance. */
export const PAY_STRATEGIES = ["auto", "statement_full", "minimum"] as const;

export const creditCards = sqliteTable("credit_cards", {
  id: id(),
  accountId: integer("account_id")
    .notNull()
    .unique()
    .references(() => accounts.id, { onDelete: "cascade" }),
  cardProductId: integer("card_product_id").references(() => cardProducts.id),
  last4: text("last4").notNull(),
  /** null = not added yet (setup "Add later"). */
  creditLimitCents: integer("credit_limit_cents"),
  /** null = not added yet; the plan uses a stand-in (core/stand-ins). */
  apr: real("apr"),
  statementDay: integer("statement_day"), // 1-31
  dueDay: integer("due_day"), // 1-31
  minPaymentCents: integer("min_payment_cents"),
  autopay: integer("autopay", { mode: "boolean" }).notNull().default(false),
  openedOn: text("opened_on"),
  /** Latest statement: balance and the date it closed (due date follows from `dueDay`). */
  statementBalanceCents: integer("statement_balance_cents"),
  statementDate: text("statement_date"),
  /** Fees (late, annual…) on the latest statement; part of the minimum due. Cleared when a new statement is entered. */
  statementFeesCents: integer("statement_fees_cents"),
  /** How the user usually pays: automatic, the statement balance in full, or the minimum due. null = automatic. */
  payStrategy: text("pay_strategy", { enum: PAY_STRATEGIES }),
  /** Paid on top of the usual payment. */
  extraPaymentCents: integer("extra_payment_cents"),
  /** A one-time extra: the due date it's for. null = every month. */
  extraPaymentUntil: text("extra_payment_until"),
  /** The first due date the extra is for: set when it was added or changed after the next due date was already paid. null = from the next payment. */
  extraPaymentFrom: text("extra_payment_from"),
  /** Month (1–12) the yearly fee is charged. null = the month the card was opened. */
  annualFeeMonth: integer("annual_fee_month"),
  /** This card's yearly fee when it differs from the card's terms (or the card isn't in the list). null = use the terms. */
  annualFeeCents: integer("annual_fee_cents"),
  /** Rewards earned and not yet redeemed: points or miles, or cents for cash back. */
  rewardsBalance: integer("rewards_balance"),
  rewardsAsOf: text("rewards_as_of"),
});

export const PROMOTION_KINDS = ["intro_apr", "balance_transfer", "deferred_interest", "signup_bonus", "activation", "other"] as const;

export const cardPromotions = sqliteTable("card_promotions", {
  id: id(),
  creditCardId: integer("credit_card_id")
    .notNull()
    .references(() => creditCards.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: PROMOTION_KINDS }).notNull(),
  description: text("description"),
  /** intro_apr / balance_transfer / deferred_interest: promo APR (usually 0). */
  promoApr: real("promo_apr"),
  /**
   * Part of the card balance this promo covers, still owed (balance transfers, financed purchases).
   * null = the promo applies to the whole card (e.g. 0% on all purchases).
   */
  balanceCents: integer("balance_cents"),
  /** 0% offers: money already set aside in savings toward paying it off before the offer ends. */
  setAsideCents: integer("set_aside_cents"),
  /** balance_transfer: fee charged on the transfer. */
  feeCents: integer("fee_cents"),
  /** deferred_interest: original financed amount, purchase date, and the APR charged back if not paid in time. */
  originalAmountCents: integer("original_amount_cents"),
  purchasedOn: text("purchased_on"),
  retroApr: real("retro_apr"),
  /** signup_bonus: spend target and bonus value. */
  spendTargetCents: integer("spend_target_cents"),
  spendProgressCents: integer("spend_progress_cents"),
  bonusValueCents: integer("bonus_value_cents"),
  /** activation: which reward rule (rotating quarter) this activation is for. */
  rewardRuleId: integer("reward_rule_id").references(() => rewardRules.id, { onDelete: "cascade" }),
  activated: integer("activated", { mode: "boolean" }),
  /** Date the user activated (matters for non-retroactive programs). */
  activatedOn: text("activated_on"),
  startsOn: text("starts_on"),
  endsOn: text("ends_on"),
  completed: integer("completed", { mode: "boolean" }).notNull().default(false),
});

// ---------------------------------------------------------------- loans

export const LOAN_TYPES = ["student", "auto", "mortgage", "personal", "other"] as const;
export const FEDERAL_LOAN_TYPES = ["direct_subsidized", "direct_unsubsidized", "plus", "consolidation", "other"] as const;

export const loans = sqliteTable("loans", {
  id: id(),
  accountId: integer("account_id")
    .notNull()
    .unique()
    .references(() => accounts.id, { onDelete: "cascade" }),
  loanType: text("loan_type", { enum: LOAN_TYPES }).notNull().default("other"),
  /** null = not added yet (setup "Add later"); the plan uses a stand-in (core/stand-ins). */
  rate: real("rate"),
  /** null = not added yet: left out of Must pay, with an alert. */
  monthlyPaymentCents: integer("monthly_payment_cents"),
  extraPaymentCents: integer("extra_payment_cents").notNull().default(0),
  dueDay: integer("due_day"),
  originalPrincipalCents: integer("original_principal_cents"),
  termMonths: integer("term_months"),
  startDate: text("start_date"),
  /** Student loans: federal or private, repayment plan, fixed/variable, Public Service Loan Forgiveness. */
  studentLoanKind: text("student_loan_kind", { enum: ["federal", "private"] }),
  repaymentPlan: text("repayment_plan", { enum: ["standard", "graduated", "extended", "income_driven"] }),
  rateType: text("rate_type", { enum: ["fixed", "variable"] }),
  pursuingPslf: integer("pursuing_pslf", { mode: "boolean" }).notNull().default(false),
  /** Federal student loans: Direct Subsidized, Direct Unsubsidized, PLUS, consolidation. */
  federalLoanType: text("federal_loan_type", { enum: FEDERAL_LOAN_TYPES }),
});

// ---------------------------------------------------------------- income

export const incomeSources = sqliteTable("income_sources", {
  id: id(),
  name: text("name").notNull(), // employer or "Side income"
  kind: text("kind", { enum: ["salary", "hourly", "bonus", "side", "other"] }).notNull().default("salary"),
  grossAnnualCents: integer("gross_annual_cents"),
  payFrequency: text("pay_frequency", { enum: FREQUENCIES }).notNull().default("biweekly"),
  nextPayday: text("next_payday"),
  /** Days between the end of a pay period and its payday (e.g. 7 when paid a week in arrears). */
  payLagDays: integer("pay_lag_days"),
  /** Typical net (take-home) per paycheck. */
  netPerPaycheckCents: integer("net_per_paycheck_cents"),
  /** Optional per-paycheck breakdown. */
  pretax401kCents: integer("pretax_401k_cents"),
  roth401kCents: integer("roth_401k_cents"),
  healthCents: integer("health_cents"),
  hsaFsaCents: integer("hsa_fsa_cents"),
  taxesCents: integer("taxes_cents"),
  otherDeductionsCents: integer("other_deductions_cents"),
  /** The main account: it gets whatever isn't split off to the accounts below. */
  depositAccountId: integer("deposit_account_id").references(() => accounts.id),
  /**
   * Up to two more accounts each paycheck is split into, by a fixed amount or a share of take-home
   * pay (one of the two is set). Applied in order, then the main account gets the rest (core/deposits).
   */
  deposit2AccountId: integer("deposit2_account_id").references(() => accounts.id),
  deposit2AmountCents: integer("deposit2_amount_cents"),
  deposit2Pct: real("deposit2_pct"),
  deposit3AccountId: integer("deposit3_account_id").references(() => accounts.id),
  deposit3AmountCents: integer("deposit3_amount_cents"),
  deposit3Pct: real("deposit3_pct"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  /** First day of work, when it's recent: the first paycheck only covers the days worked. */
  startDate: text("start_date"),
  /** When a payday lands on a weekend or federal holiday: paid the business day before, after, or that day anyway. */
  paydayShift: text("payday_shift", { enum: ["before", "after", "none"] }).notNull().default("before"),
  /** The amount changes from paycheck to paycheck (tips, commission, hours); `netPerPaycheckCents` is a low, typical one. */
  irregular: integer("irregular", { mode: "boolean" }).notNull().default(false),
});

/** A raise or other lasting pay change: from the payday `effectiveOn` on, take-home is `netPerPaycheckCents`. */
export const incomeChanges = sqliteTable(
  "income_changes",
  {
    id: id(),
    incomeSourceId: integer("income_source_id")
      .notNull()
      .references(() => incomeSources.id, { onDelete: "cascade" }),
    /** The first scheduled payday with the new amount. */
    effectiveOn: text("effective_on").notNull(),
    netPerPaycheckCents: integer("net_per_paycheck_cents").notNull(),
    grossAnnualCents: integer("gross_annual_cents"),
    note: text("note"),
  },
  (t) => [uniqueIndex("income_changes_income_date").on(t.incomeSourceId, t.effectiveOn)],
);

/**
 * A one-time take-home amount for one payday (unpaid time off, overtime, a bonus, a final or first
 * paycheck). `payDate` is the regular scheduled payday, before any weekend/holiday move.
 */
export const paycheckAdjustments = sqliteTable(
  "paycheck_adjustments",
  {
    id: id(),
    incomeSourceId: integer("income_source_id")
      .notNull()
      .references(() => incomeSources.id, { onDelete: "cascade" }),
    payDate: text("pay_date").notNull(),
    netCents: integer("net_cents").notNull(),
    note: text("note"),
  },
  (t) => [uniqueIndex("paycheck_adjustments_income_date").on(t.incomeSourceId, t.payDate)],
);

export const paychecks = sqliteTable("paychecks", {
  id: id(),
  incomeSourceId: integer("income_source_id")
    .notNull()
    .references(() => incomeSources.id, { onDelete: "cascade" }),
  payDate: text("pay_date").notNull(),
  grossCents: integer("gross_cents").notNull(),
  netCents: integer("net_cents").notNull(),
  pretax401kCents: integer("pretax_401k_cents"),
  roth401kCents: integer("roth_401k_cents"),
  employerMatchCents: integer("employer_match_cents"),
  taxesCents: integer("taxes_cents"),
  otherDeductionsCents: integer("other_deductions_cents"),
});

// ---------------------------------------------------------------- retirement

export const VESTING_SCHEDULES = ["immediate", "cliff", "graded"] as const;

export const retirementSettings = sqliteTable("retirement_settings", {
  id: id(),
  accountId: integer("account_id")
    .notNull()
    .unique()
    .references(() => accounts.id, { onDelete: "cascade" }),
  /** 401k: % of gross. Roth IRA: unused (use annualContributionCents). */
  traditionalPct: real("traditional_pct"),
  rothPct: real("roth_pct"),
  /** e.g. 100% match up to 4% of salary: matchRate 1.0, matchUpToPct 0.04. */
  matchRate: real("match_rate"),
  matchUpToPct: real("match_up_to_pct"),
  /**
   * Roth IRA planned contribution per year. `contributedThisYearCents` is legacy (pre-0004): it was
   * backfilled into ira_contributions and is no longer read.
   */
  annualContributionCents: integer("annual_contribution_cents"),
  contributedThisYearCents: integer("contributed_this_year_cents"),
  goalCents: integer("goal_cents"),
  goalDate: text("goal_date"),
  expectedReturn: real("expected_return").notNull().default(0.07),
  /** % of the employer's money that's yours now, entered by hand. Used when there's no vesting schedule. */
  vestedPct: real("vested_pct"),
  /**
   * 401(k) employer money: immediate (yours right away), cliff (all of it after `vestingYears`), or
   * graded (an equal share each full year until `vestingYears`). Years count from `vestingStartDate`
   * (usually the hire date).
   */
  vestingSchedule: text("vesting_schedule", { enum: VESTING_SCHEDULES }),
  vestingYears: integer("vesting_years"),
  vestingStartDate: text("vesting_start_date"),
  /** The employer's money in the account (match and profit sharing), from the 401(k) website. */
  employerBalanceCents: integer("employer_balance_cents"),
});

/**
 * IRA contributions, each tagged with the tax year it counts toward. Contributions made from
 * Jan 1 to the filing deadline (~Apr 15) can count toward the previous tax year.
 */
export const iraContributions = sqliteTable(
  "ira_contributions",
  {
    id: id(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    date: text("date").notNull(),
    taxYear: integer("tax_year").notNull(),
    amountCents: integer("amount_cents").notNull(),
    note: text("note"),
  },
  (t) => [index("ira_contributions_account_year").on(t.accountId, t.taxYear)],
);

/** IRS limits per year — data, not code. Update annually. */
export const yearlyLimits = sqliteTable(
  "yearly_limits",
  {
    id: id(),
    year: integer("year").notNull(),
    kind: text("kind", { enum: ["401k_employee", "401k_catchup", "401k_catchup_60_63", "ira", "ira_catchup", "hsa_self", "hsa_family"] }).notNull(),
    amountCents: integer("amount_cents").notNull(),
  },
  (t) => [uniqueIndex("yearly_limits_year_kind").on(t.year, t.kind)],
);

// ---------------------------------------------------------------- savings & recurring

export const savingsGoals = sqliteTable("savings_goals", {
  id: id(),
  name: text("name").notNull(),
  /** null = not added yet (only a reminder: goals are funded by their monthly amount). */
  targetCents: integer("target_cents"),
  targetDate: text("target_date"),
  linkedAccountId: integer("linked_account_id").references(() => accounts.id, { onDelete: "set null" }),
  monthlyContributionCents: integer("monthly_contribution_cents"),
  priority: integer("priority").notNull().default(0),
});

export const recurringExpenses = sqliteTable("recurring_expenses", {
  id: id(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["subscription", "bill"] }).notNull().default("subscription"),
  /** null = not added yet: left out of totals, with a note. */
  amountCents: integer("amount_cents"),
  currency: text("currency", { enum: CURRENCIES }).notNull().default("USD"),
  frequency: text("frequency", { enum: FREQUENCIES }).notNull().default("monthly"),
  nextChargeOn: text("next_charge_on"),
  paidWithAccountId: integer("paid_with_account_id").references(() => accounts.id, { onDelete: "set null" }),
  category: text("category").notNull().default("other"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
});

// ---------------------------------------------------------------- transactions

export const transactions = sqliteTable(
  "transactions",
  {
    id: id(),
    date: text("date").notNull(),
    /** Positive = money out (expense), negative = money in (refund/income). Original currency. */
    amountCents: integer("amount_cents").notNull(),
    currency: text("currency", { enum: CURRENCIES }).notNull().default("USD"),
    amountUsdCents: integer("amount_usd_cents").notNull(),
    fxRate: real("fx_rate"),
    merchant: text("merchant"),
    /** Original description as exported by the bank (dedupe ids are derived from it). */
    description: text("description"),
    category: text("category").notNull().default("other"),
    /** Issuer's own category label, kept for re-mapping. */
    rawCategory: text("raw_category"),
    /** Card payments / account transfers: kept for reconciliation, excluded from spending. */
    isTransfer: integer("is_transfer", { mode: "boolean" }).notNull().default(false),
    accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
    source: text("source", { enum: ["manual", "csv", "plaid", "simplefin"] }).notNull().default("manual"),
    /** Provider id (Plaid) or content hash (CSV) for de-duplication. */
    externalId: text("external_id"),
    notes: text("notes"),
    createdAt: createdAt(),
  },
  (t) => [
    index("transactions_date").on(t.date),
    uniqueIndex("transactions_source_external").on(t.source, t.externalId),
  ],
);

// ---------------------------------------------------------------- payments made

export const PAYMENT_KINDS = ["card", "loan", "bill"] as const;

/**
 * A payment the user marked as made ("Mark paid"): a card, loan or bill, for the payment due `dueOn`.
 * Saving one also lowers the paying account and the card or loan (new balance snapshots, same history
 * entry), so the plan sees what's left of that due date and what's in the bank now.
 */
export const payments = sqliteTable(
  "payments",
  {
    id: id(),
    kind: text("kind", { enum: PAYMENT_KINDS }).notNull(),
    creditCardId: integer("credit_card_id").references(() => creditCards.id, { onDelete: "cascade" }),
    loanId: integer("loan_id").references(() => loans.id, { onDelete: "cascade" }),
    recurringExpenseId: integer("recurring_expense_id").references(() => recurringExpenses.id, { onDelete: "cascade" }),
    /** The due date this payment is for (an early payment is for a later one). */
    dueOn: text("due_on").notNull(),
    paidOn: text("paid_on").notNull(),
    amountCents: integer("amount_cents").notNull(),
    /** The bank account it came out of; null = not from an account in the app. */
    fromAccountId: integer("from_account_id").references(() => accounts.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [index("payments_due_on").on(t.dueOn)],
);

// ---------------------------------------------------------------- change history (undo)

/** One user action (e.g. "Updated balances") = one batch of row-level changes. */
export const changeBatches = sqliteTable("change_batches", {
  id: id(),
  label: text("label").notNull(),
  createdAt: createdAt(),
  /** Set on a batch once it has been reverted, pointing at the batch that reverted it. */
  revertedByBatchId: integer("reverted_by_batch_id"),
  /** Set on a revert batch, pointing at the batch it reverted. */
  revertOfBatchId: integer("revert_of_batch_id"),
  /** "sync" for bank-sync batches: the sidebar Undo skips them (they can still be undone from History). */
  origin: text("origin", { enum: ["user", "sync"] }).notNull().default("user"),
});

export const changeLog = sqliteTable(
  "change_log",
  {
    id: id(),
    batchId: integer("batch_id")
      .notNull()
      .references(() => changeBatches.id, { onDelete: "cascade" }),
    tableName: text("table_name").notNull(),
    rowPk: text("row_pk").notNull(),
    action: text("action", { enum: ["insert", "update", "delete"] }).notNull(),
    before: text("before", { mode: "json" }).$type<Record<string, unknown> | null>(),
    after: text("after", { mode: "json" }).$type<Record<string, unknown> | null>(),
  },
  (t) => [index("change_log_batch").on(t.batchId)],
);

// ---------------------------------------------------------------- settings

export const appSettings = sqliteTable("app_settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

/**
 * Setup fields marked "Skip, doesn't apply" for one record (e.g. a card's yearly fee). Fields left empty
 * and not listed here show as "Still to add". `kind` is a setup-field kind (core/setup-fields). There is
 * no foreign key because the record can live in several tables: deleteRecord removes a record's rows.
 */
export const skippedFields = sqliteTable(
  "skipped_fields",
  {
    id: id(),
    kind: text("kind").notNull(),
    recordId: integer("record_id").notNull(),
    field: text("field").notNull(),
  },
  (t) => [uniqueIndex("skipped_fields_unique").on(t.kind, t.recordId, t.field)],
);

// ---------------------------------------------------------------- housing

/** Where the user lives: rent or own. One optional row per profile. */
export const housing = sqliteTable("housing", {
  id: id(),
  mode: text("mode", { enum: ["rent", "own"] }).notNull(),
  // rent
  monthlyRentCents: integer("monthly_rent_cents"),
  rentersInsuranceMonthlyCents: integer("renters_insurance_monthly_cents"),
  leaseEndsOn: text("lease_ends_on"),
  paidWithAccountId: integer("paid_with_account_id").references(() => accounts.id, { onDelete: "set null" }),
  // own
  mortgageLoanId: integer("mortgage_loan_id").references(() => loans.id, { onDelete: "set null" }),
  escrowMonthlyCents: integer("escrow_monthly_cents"),
  propertyTaxAnnualCents: integer("property_tax_annual_cents"),
  homeInsuranceAnnualCents: integer("home_insurance_annual_cents"),
  hoaMonthlyCents: integer("hoa_monthly_cents"),
  homeValueAccountId: integer("home_value_account_id").references(() => accounts.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

// ---------------------------------------------------------------- budgets

/** Monthly spending limit per category (compared with this month's non-transfer transactions). */
export const categoryBudgets = sqliteTable(
  "category_budgets",
  {
    id: id(),
    category: text("category").notNull(),
    monthlyLimitCents: integer("monthly_limit_cents").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
  },
  (t) => [uniqueIndex("category_budgets_category").on(t.category)],
);

// ---------------------------------------------------------------- Roth IRA eligibility

/** married_separate_apart: married filing separately and lived apart all year — the IRS uses the single range. */
export const FILING_STATUSES = ["single", "married_joint", "married_separate", "married_separate_apart", "head_of_household"] as const;
export type FilingStatus = (typeof FILING_STATUSES)[number];

/** The user's filing status and estimated modified AGI for a year (one row per year). */
export const rothEligibility = sqliteTable(
  "roth_eligibility",
  {
    id: id(),
    year: integer("year").notNull(),
    filingStatus: text("filing_status", { enum: FILING_STATUSES }).notNull(),
    magiCents: integer("magi_cents").notNull(),
  },
  (t) => [uniqueIndex("roth_eligibility_year").on(t.year)],
);

/** IRS Roth IRA MAGI phase-out ranges per year and filing status — data, not code (seeded; see seed-profile.ts). */
export const rothPhaseouts = sqliteTable(
  "roth_phaseouts",
  {
    id: id(),
    year: integer("year").notNull(),
    filingStatus: text("filing_status", { enum: FILING_STATUSES }).notNull(),
    lowerCents: integer("lower_cents").notNull(),
    upperCents: integer("upper_cents").notNull(),
  },
  (t) => [uniqueIndex("roth_phaseouts_year_status").on(t.year, t.filingStatus)],
);

// ---------------------------------------------------------------- credit score

export const CREDIT_BUREAUS = ["equifax", "experian", "transunion", "other"] as const;
export const SCORE_MODELS = ["fico", "vantage", "other"] as const;

/** Credit scores as the user checks them (a bank app, a card's free FICO, a bureau). */
export const creditScores = sqliteTable("credit_scores", {
  id: id(),
  checkedOn: text("checked_on").notNull(),
  score: integer("score").notNull(),
  bureau: text("bureau", { enum: CREDIT_BUREAUS }),
  model: text("model", { enum: SCORE_MODELS }),
  /** Where it was checked, e.g. "Discover Scorecard". */
  source: text("source"),
});

// ---------------------------------------------------------------- bank sync (SimpleFIN)
// The access secret is NOT here: it lives in DATA_DIR/profiles/<id>/simplefin.json, outside the
// database, its history and its backups.

/** Which bank account (SimpleFIN's id) feeds which of your accounts, and how. */
export const syncLinks = sqliteTable(
  "sync_links",
  {
    id: id(),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    provider: text("provider", { enum: ["simplefin"] }).notNull().default("simplefin"),
    remoteAccountId: text("remote_account_id").notNull(),
    remoteName: text("remote_name").notNull(),
    remoteOrg: text("remote_org"),
    /** Flip the bank's signs (set if the preview showed money owed or spent the wrong way round). */
    flipSign: integer("flip_sign", { mode: "boolean" }).notNull().default(false),
    /** Bring in transactions too (only for checking, savings, HYSA and cards); else balances only. */
    syncTransactions: integer("sync_transactions", { mode: "boolean" }).notNull().default(true),
    /** First day of transactions to bring in (the day after the last CSV import, so nothing doubles). */
    transactionsFrom: text("transactions_from"),
    lastSyncedAt: text("last_synced_at"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("sync_links_account").on(t.accountId), uniqueIndex("sync_links_remote").on(t.provider, t.remoteAccountId)],
);

/**
 * Every transaction id bank sync has brought in, kept even if the transaction is later deleted or its
 * sync undone, so it never comes back. Not part of undo history.
 */
export const syncSeen = sqliteTable(
  "sync_seen",
  {
    provider: text("provider", { enum: ["simplefin"] }).notNull(),
    externalId: text("external_id").notNull(),
    seenAt: text("seen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.provider, t.externalId] })],
);

/** One row per sync attempt: when, how it went, and SimpleFIN's own messages. Not part of undo history. */
export const syncRuns = sqliteTable("sync_runs", {
  id: id(),
  provider: text("provider", { enum: ["simplefin"] }).notNull().default("simplefin"),
  /** auto = the daily job; manual = Sync now; preview = the Bank sync page's preview (also one request). */
  trigger: text("trigger", { enum: ["auto", "manual", "preview"] }).notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  ok: integer("ok", { mode: "boolean" }).notNull().default(false),
  transactionsAdded: integer("transactions_added").notNull().default(0),
  balancesAdded: integer("balances_added").notNull().default(0),
  /** Messages from SimpleFIN or the sync, as a JSON array of strings. */
  messages: text("messages", { mode: "json" }).$type<string[]>(),
  batchId: integer("batch_id"),
});
