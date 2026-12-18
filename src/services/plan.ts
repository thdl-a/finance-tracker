/** "Your plan": loads a profile's data into the plan engine (core/plan.ts), plus the plan's settings. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { debitSpending, IMPORTED_SOURCES, loadSpendingRows } from "./spending-analysis";
import { accounts, appSettings, cardPromotions, categoryBudgets, incomeChanges, incomeSources, paycheckAdjustments, yearlyLimits } from "@/db/schema";
import { openIraTaxYears } from "@/core/retirement";
import { containsWord, setAside } from "@/core/bills";
import { addDays, addMonths, advance, daysBetween, formatDate, formatMonth, nextDayOfMonth, rollForward, today as todayFn, type Frequency, type ISODate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { DepositPlan, DepositSplit } from "@/core/deposits";
import { buildPlan, DEFAULT_PLAN_SETTINGS, lastDueOnOrBefore, paycheckOn, rothOutlook, regularNetOn, type PlanIncome, type PlanInput, type PlanScheduled, type PlanSettings, type PlanView } from "@/core/plan";
import { cardMinimumDue, cardPaidTowardNext, extraPaymentFor, nextStatementAfter, splitPaymentCents, statementPayment, type PaymentMade } from "@/core/statements";
import { cardAprOf, missingValueNotes } from "@/core/stand-ins";
import { activePromo, buildDebts } from "./debt";
import { loadOverview } from "./overview";
import { loadRetirement, resolveLimit } from "./retirement";

// ---------------------------------------------------------------- settings

const SETTINGS_KEY = "plan.settings";

export const PlanSettingsInput = z.object({
  expectedReturn: z.number().min(0).max(0.3),
  cushionMonths: z.number().min(0).max(12),
  emergencyMonths: z.number().min(0).max(24),
  /** null = use your savings account's rate. */
  savingsRate: z.number().min(0).max(0.2).nullable().default(null),
  /** Set when savingsRate was saved by this version (older saves wrote the 4% default along with the rest). */
  savingsRateSet: z.boolean().optional(),
  retirementPct: z.number().min(0).max(0.9).default(DEFAULT_PLAN_SETTINGS.retirementPct),
  spendingMonthlyCents: z.number().int().min(0).nullable(),
});

/**
 * The plan's settings. The savings rate comes from your savings account (the best rate among savings
 * accounts that have one) unless you typed your own in Plan settings. Older saves wrote the 4% built-in
 * default along with the other settings, so a 4% saved before `savingsRateSet` existed follows the account.
 */
export async function loadPlanSettings(db: DB): Promise<PlanSettings> {
  const [[row], acctRows] = await Promise.all([
    db.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY)),
    db.select({ name: accounts.name, type: accounts.type, rate: accounts.annualRate, archived: accounts.archived }).from(accounts),
  ]);
  let stored: Partial<z.infer<typeof PlanSettingsInput>> = {};
  if (row) {
    try {
      stored = PlanSettingsInput.partial().parse(JSON.parse(row.value));
    } catch {
      stored = {};
    }
  }
  const { savingsRate: own, savingsRateSet, ...rest } = stored;
  const settings: PlanSettings = { ...DEFAULT_PLAN_SETTINGS, ...rest, savingsRateFrom: null };
  if (own != null && (savingsRateSet || own !== LEGACY_SAVINGS_DEFAULT)) return { ...settings, savingsRate: own };
  const best = acctRows
    .filter((a) => !a.archived && (a.type === "savings" || a.type === "hysa") && a.rate != null && a.rate > 0)
    .sort((a, b) => b.rate! - a.rate!)[0];
  if (best) return { ...settings, savingsRate: best.rate!, savingsRateFrom: best.name };
  return { ...settings, savingsRate: own ?? DEFAULT_PLAN_SETTINGS.savingsRate };
}

const LEGACY_SAVINGS_DEFAULT = 0.04;

export async function savePlanSettings(db: DB, input: z.input<typeof PlanSettingsInput>) {
  const v = PlanSettingsInput.parse(input);
  const value = JSON.stringify({ ...v, savingsRateSet: true });
  return recordChanges(db, "Changed plan settings", async (rec) => {
    const [row] = await rec.tx.select().from(appSettings).where(eq(appSettings.key, SETTINGS_KEY));
    return row ? rec.update(appSettings, SETTINGS_KEY, { value }) : rec.insert(appSettings, { key: SETTINGS_KEY, value });
  });
}

// ---------------------------------------------------------------- HSA

const HSA_KEY = "hsa.settings";
/** Extra HSA room from age 55 (set by law, not indexed). */
const HSA_CATCH_UP_CENTS = 100_000;

export const HsaSettingsInput = z.object({
  coverage: z.enum(["self", "family"]),
  /** Put in so far per tax year (you and your employer), e.g. { "2026": 120000 }. */
  contributed: z.record(z.string().regex(/^\d{4}$/), z.number().int().min(0)),
});
export type HsaSettings = z.infer<typeof HsaSettingsInput>;

export async function loadHsaSettings(db: DB): Promise<HsaSettings> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, HSA_KEY));
  try {
    if (row) return HsaSettingsInput.parse(JSON.parse(row.value));
  } catch {
    /* fall through to the default */
  }
  return { coverage: "self", contributed: {} };
}

export async function saveHsaSettings(db: DB, input: z.input<typeof HsaSettingsInput>) {
  const value = JSON.stringify(HsaSettingsInput.parse(input));
  return recordChanges(db, "Changed HSA settings", async (rec) => {
    const [row] = await rec.tx.select().from(appSettings).where(eq(appSettings.key, HSA_KEY));
    return row ? rec.update(appSettings, HSA_KEY, { value }) : rec.insert(appSettings, { key: HSA_KEY, value });
  });
}

export interface HsaYear {
  taxYear: number;
  deadline: ISODate;
  /** Limit for the coverage, with the age-55 catch-up; null when it isn't in the app. */
  limitCents: number | null;
  contributedCents: number;
  /** Shown when the limit comes from an earlier year. */
  note: string | null;
}

/** Limit for one tax year: the coverage's IRS limit, plus $1,000 from the year you turn 55. */
function hsaLimit(limitRows: (typeof yearlyLimits.$inferSelect)[], coverage: HsaSettings["coverage"], taxYear: number, birthYear: number | null | undefined) {
  const l = resolveLimit(limitRows, coverage === "family" ? "hsa_family" : "hsa_self", taxYear);
  const catchUp = birthYear != null && taxYear - birthYear >= 55 ? HSA_CATCH_UP_CENTS : 0;
  return { amountCents: l.amountCents == null ? null : l.amountCents + catchUp, note: l.amountCents != null && l.year !== taxYear ? `using the ${l.year} limit until the ${taxYear} limit is added` : null };
}

/** The HSA, if there is one: each open tax year (the previous one stays open until Apr 15) with its limit and what's in. */
export async function loadHsa(db: DB, on: ISODate, birthYear?: number | null) {
  const [[account], settings, limitRows] = await Promise.all([
    db.select().from(accounts).where(and(eq(accounts.type, "hsa"), eq(accounts.archived, false))),
    loadHsaSettings(db),
    db.select().from(yearlyLimits),
  ]);
  if (!account) return null;
  const years: HsaYear[] = openIraTaxYears(on).map(({ taxYear, deadline }) => {
    const l = hsaLimit(limitRows, settings.coverage, taxYear, birthYear);
    return { taxYear, deadline, limitCents: l.amountCents, contributedCents: settings.contributed[String(taxYear)] ?? 0, note: l.note };
  });
  const next = Number(on.slice(0, 4)) + 1;
  return { account, settings, years, nextYearLimitCents: hsaLimit(limitRows, settings.coverage, next, birthYear).amountCents, nextYear: next };
}

// ---------------------------------------------------------------- setup progress

const SKIPPED_KEY = "setup.skipped";
const SKIPPED_BILLS_KEY = "setup.skippedBills";

/** A list of strings kept as JSON in one app setting. */
async function loadList(db: DB, key: string): Promise<string[]> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
  try {
    const v = row ? JSON.parse(row.value) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function setInList(db: DB, key: string, item: string, on: boolean, label: string) {
  const current = await loadList(db, key);
  const value = JSON.stringify(on ? [...new Set([...current, item])] : current.filter((s) => s !== item));
  return recordChanges(db, label, async (rec) => {
    const [row] = await rec.tx.select().from(appSettings).where(eq(appSettings.key, key));
    return row ? rec.update(appSettings, key, { value }) : rec.insert(appSettings, { key, value });
  });
}

/** Setup steps the person marked "doesn't apply to me". */
export const loadSkippedSteps = (db: DB) => loadList(db, SKIPPED_KEY);

export const setStepSkipped = (db: DB, step: string, skipped: boolean) =>
  setInList(db, SKIPPED_KEY, step, skipped, skipped ? `Skipped setup step: ${step}` : `Un-skipped setup step: ${step}`);

const MODE_KEY = "setup.mode";
/** Quick setup asks only what the plan needs; full setup goes through every step. */
export type SetupMode = "quick" | "full";

/** The setup chosen on the welcome screen (full for profiles set up before there was a choice). */
export async function loadSetupMode(db: DB): Promise<SetupMode> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, MODE_KEY));
  return row?.value === "quick" ? "quick" : "full";
}

export async function saveSetupMode(db: DB, mode: SetupMode) {
  return recordChanges(db, mode === "quick" ? "Chose quick setup" : "Chose full setup", async (rec) => {
    const [row] = await rec.tx.select().from(appSettings).where(eq(appSettings.key, MODE_KEY));
    return row ? rec.update(appSettings, MODE_KEY, { value: mode }) : rec.insert(appSettings, { key: MODE_KEY, value: mode });
  });
}

/** Common bills (core/bills COMMON_BILLS keys) marked "doesn't apply", so setup stops suggesting them. */
export const loadSkippedCommonBills = (db: DB) => loadList(db, SKIPPED_BILLS_KEY);

export const setCommonBillSkipped = (db: DB, key: string, name: string, skipped: boolean) =>
  setInList(db, SKIPPED_BILLS_KEY, key, skipped, skipped ? `${name} doesn't apply` : `${name} suggested again`);

// ---------------------------------------------------------------- spending estimate

/**
 * Everyday spending per month, in two parts:
 * - debit: checking accounts with imported bank files use the per-category analysis (services/spending-analysis),
 *   which handles one-offs and swings;
 * - everything else (card transactions, spending added by hand): the average of the last 3 full months with
 *   any spending, bills left out (the plan counts them separately).
 * With neither, the total of your spending limits; with none of those, nothing. Your own figure wins.
 * `byAccount` is the part bought on each account (cards matter to the plan: see PlanScheduled.usualSpendingCents).
 */
export async function estimateSpending(
  db: DB,
  billNames: string[],
  today: ISODate,
  override: number | null,
): Promise<PlanInput["spending"]> {
  if (override != null) {
    const own = { monthlyCents: override, source: "override" as const, detail: `Your own figure: ${formatMoney(override)} a month` };
    if (override <= 0) return own;
    // How much of it goes on each card: in the same proportion as your recent spending.
    const est = await estimateSpending(db, billNames, today, null);
    if (!est.byAccount || est.monthlyCents <= 0) return own;
    return { ...own, byAccount: Object.fromEntries(Object.entries(est.byAccount).map(([id, c]) => [id, Math.round((c * override) / est.monthlyCents)])) };
  }
  const debit = await debitSpending(db, today);
  const debitIds = new Set(debit.parts.map((p) => p.accountId));

  const thisMonth = `${today.slice(0, 7)}-01`;
  const from = addMonths(thisMonth, -3);
  const rows = (await loadSpendingRows(db, { from, to: addDays(thisMonth, -1) }))
    .filter((t) => t.moved == null)
    .map((t) => ({ date: t.date, cents: t.amountUsdCents, merchant: t.merchant, description: t.description, accountId: t.accountId, source: t.source }));
  const names = billNames.map((n) => n.toLowerCase().trim()).filter((n) => n.length >= 3);
  const isBill = (r: { merchant: string | null; description: string | null }) => {
    const text = `${r.merchant ?? ""} ${r.description ?? ""}`.toLowerCase();
    return names.some((n) => containsWord(text, n));
  };
  const byMonth = new Map<string, number>();
  // The same spending by account, so a card's purchases can be counted in its own bill (core/plan).
  const byAccount = new Map<string, Map<number, number>>();
  for (const r of rows) {
    if (r.cents <= 0 || isBill(r) || ((IMPORTED_SOURCES as string[]).includes(r.source) && r.accountId != null && debitIds.has(r.accountId))) continue;
    const m = r.date.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + r.cents);
    if (r.accountId == null) continue;
    const accts = byAccount.get(m) ?? new Map<number, number>();
    byAccount.set(m, accts.set(r.accountId, (accts.get(r.accountId) ?? 0) + r.cents));
  }
  // A first month the records start partway into (a bank linked on the 13th) would pull the average down:
  // drop it when there are full months, else scale it up to a whole month and say so.
  const firstDate = rows.reduce<ISODate | null>((min, r) => (min == null || r.date < min ? r.date : min), null);
  let partial: { month: string; from: ISODate } | null = null;
  if (firstDate && Number(firstDate.slice(8, 10)) > 3 && byMonth.has(firstDate.slice(0, 7))) {
    const month = firstDate.slice(0, 7);
    if (byMonth.size > 1) byMonth.delete(month);
    else {
      const monthEnd = addDays(addMonths(`${month}-01`, 1), -1);
      const days = Number(monthEnd.slice(8, 10));
      const covered = days - Number(firstDate.slice(8, 10)) + 1;
      byMonth.set(month, Math.round((byMonth.get(month)! * days) / covered));
      for (const [id, cents] of byAccount.get(month) ?? []) byAccount.get(month)!.set(id, (cents * days) / covered);
      partial = { month, from: firstDate };
    }
  }
  const months = [...byMonth.keys()].sort();
  const perAccount: Record<number, number> = {};
  for (const m of months) for (const [id, cents] of byAccount.get(m) ?? []) perAccount[id] = (perAccount[id] ?? 0) + cents / months.length;
  for (const id of Object.keys(perAccount)) perAccount[Number(id)] = Math.round(perAccount[Number(id)]);
  const restCents = byMonth.size ? Math.round([...byMonth.values()].reduce((s, c) => s + c, 0) / byMonth.size) : 0;
  const span = (ms: string[]) =>
    partial ? `${formatDate(partial.from)} on, scaled to a full month` : ms.length === 1 ? formatMonth(ms[0]) : `${formatMonth(ms[0])} – ${formatMonth(ms[ms.length - 1])}`;

  if (debit.parts.length > 0) {
    const debitMonths = [...new Set(debit.parts.flatMap((p) => p.months))].sort();
    const where = `${debit.parts.map((p) => p.name).join(" and ")}, ${span(debitMonths)}${debitMonths.length < 3 ? " (early estimate)" : ""}`;
    if (restCents === 0) return { monthlyCents: debit.totalCents, source: "debit", label: "Debit spending", detail: `From ${where}` };
    return {
      monthlyCents: debit.totalCents + restCents,
      source: "debit",
      byAccount: perAccount,
      detail: `Debit ${formatMoney(debit.totalCents)} (from ${where}) + ${formatMoney(restCents)} other spending (your average from ${span(months)}, not counting bills)`,
    };
  }
  if (byMonth.size > 0) return { monthlyCents: restCents, source: "history", byAccount: perAccount, detail: `Your monthly average from ${span(months)}, not counting bills` };
  const budgets = await db.select().from(categoryBudgets).where(eq(categoryBudgets.active, true));
  const limits = budgets.reduce((s, b) => s + b.monthlyLimitCents, 0);
  if (limits > 0) return { monthlyCents: limits, source: "limits", detail: "The total of your spending limits (no spending history yet)" };
  return { monthlyCents: 0, source: "none", detail: "No spending logged yet" };
}

// ---------------------------------------------------------------- paychecks

type IncomeRow = typeof incomeSources.$inferSelect;
type AdjustmentRow = typeof paycheckAdjustments.$inferSelect;
type ChangeRow = typeof incomeChanges.$inferSelect;

/** Take-home per paycheck as of `on`, after any raise or pay change by then. */
export function currentNetCents(i: IncomeRow, changes: ChangeRow[], on: ISODate): number {
  return regularNetOn({ netPerPaycheckCents: i.netPerPaycheckCents ?? 0, changes: changes.filter((c) => c.incomeSourceId === i.id) }, on);
}

const SAVINGS_TYPES = new Set(["savings", "hysa"]);

/** Where a paycheck is deposited, from the income's main account and its split accounts (core/deposits). */
export function depositPlanOf(i: IncomeRow, accts: readonly { id: number; name: string; type: string }[]): DepositPlan | null {
  const acct = (id: number | null) => (id == null ? undefined : accts.find((a) => a.id === id));
  const main = acct(i.depositAccountId);
  const splits: DepositSplit[] = [];
  for (const [id, amountCents, pct] of [
    [i.deposit2AccountId, i.deposit2AmountCents, i.deposit2Pct],
    [i.deposit3AccountId, i.deposit3AmountCents, i.deposit3Pct],
  ] as const) {
    const a = acct(id);
    if (a && (amountCents != null || pct != null)) splits.push({ name: a.name, toSavings: SAVINGS_TYPES.has(a.type), amountCents, pct });
  }
  if (!main && splits.length === 0) return null;
  return { main: { name: main?.name ?? null, toSavings: !!main && SAVINGS_TYPES.has(main.type) }, splits };
}

function toPlanIncome(i: IncomeRow, adjustments: AdjustmentRow[], changes: ChangeRow[] = [], accts: readonly { id: number; name: string; type: string }[] = []): PlanIncome {
  return {
    name: i.name,
    netPerPaycheckCents: i.netPerPaycheckCents ?? 0,
    payFrequency: i.payFrequency as Frequency,
    nextPayday: i.nextPayday,
    startDate: i.startDate,
    payLagDays: i.payLagDays,
    paydayShift: i.paydayShift,
    adjustments: adjustments.filter((a) => a.incomeSourceId === i.id),
    changes: changes.filter((c) => c.incomeSourceId === i.id),
    deposit: depositPlanOf(i, accts),
  };
}

/** The next `count` paychecks for one income: scheduled date, arrival date, amount and why it differs. */
export async function upcomingPaychecks(db: DB, incomeId: number, today: ISODate = todayFn(), count = 8) {
  const [row] = await db.select().from(incomeSources).where(eq(incomeSources.id, incomeId));
  if (!row || !row.netPerPaycheckCents) return [];
  const [adjustments, changes] = await Promise.all([
    db.select().from(paycheckAdjustments).where(eq(paycheckAdjustments.incomeSourceId, incomeId)),
    db.select().from(incomeChanges).where(eq(incomeChanges.incomeSourceId, incomeId)),
  ]);
  const inc = toPlanIncome(row, adjustments, changes);
  const out = [];
  let d = rollForward(row.nextPayday ?? today, inc.payFrequency, addDays(today, -5));
  for (let n = 0; out.length < count && n < 100; n++) {
    const p = paycheckOn(inc, d);
    if (p.date >= today) out.push({ ...p, adjustmentId: adjustments.find((a) => a.payDate === d)?.id ?? null });
    d = advance(d, inc.payFrequency);
  }
  return out;
}

export const PaycheckAdjustmentInput = z.object({
  incomeSourceId: z.number().int(),
  payDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  netCents: z.number().int().min(0),
  note: z.string().trim().max(120).nullish(),
});

/** Set (or replace) a one-time take-home amount for one scheduled payday. */
export async function setPaycheckAdjustment(db: DB, input: z.input<typeof PaycheckAdjustmentInput>) {
  const v = PaycheckAdjustmentInput.parse(input);
  const [inc] = await db.select().from(incomeSources).where(eq(incomeSources.id, v.incomeSourceId));
  if (!inc) throw new Error("That income isn't there anymore. Refresh the page and try again.");
  return recordChanges(db, `One-time paycheck: ${inc.name} on ${v.payDate}`, async (rec) => {
    const [existing] = await rec.tx
      .select()
      .from(paycheckAdjustments)
      .where(and(eq(paycheckAdjustments.incomeSourceId, v.incomeSourceId), eq(paycheckAdjustments.payDate, v.payDate)));
    const values = { netCents: v.netCents, note: v.note ?? null };
    return existing ? rec.update(paycheckAdjustments, existing.id, values) : rec.insert(paycheckAdjustments, { ...values, incomeSourceId: v.incomeSourceId, payDate: v.payDate });
  });
}

export async function removePaycheckAdjustment(db: DB, id: number) {
  return recordChanges(db, "Removed one-time paycheck amount", (rec) => rec.delete(paycheckAdjustments, id));
}

export const IncomeChangeInput = z.object({
  incomeSourceId: z.number().int(),
  effectiveOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  netPerPaycheckCents: z.number().int().min(0),
  grossAnnualCents: z.number().int().min(0).nullish(),
  note: z.string().trim().max(120).nullish(),
});

/** A raise or other lasting pay change from a payday on (one per income per date; saving again replaces it). */
export async function setIncomeChange(db: DB, input: z.input<typeof IncomeChangeInput>) {
  const v = IncomeChangeInput.parse(input);
  const [inc] = await db.select().from(incomeSources).where(eq(incomeSources.id, v.incomeSourceId));
  if (!inc) throw new Error("That income isn't there anymore. Refresh the page and try again.");
  return recordChanges(db, `Pay change: ${inc.name} from ${formatDate(v.effectiveOn)}`, async (rec) => {
    const [existing] = await rec.tx
      .select()
      .from(incomeChanges)
      .where(and(eq(incomeChanges.incomeSourceId, v.incomeSourceId), eq(incomeChanges.effectiveOn, v.effectiveOn)));
    const values = { netPerPaycheckCents: v.netPerPaycheckCents, grossAnnualCents: v.grossAnnualCents ?? null, note: v.note ?? null };
    return existing ? rec.update(incomeChanges, existing.id, values) : rec.insert(incomeChanges, { ...values, incomeSourceId: v.incomeSourceId, effectiveOn: v.effectiveOn });
  });
}

export async function removeIncomeChange(db: DB, id: number) {
  return recordChanges(db, "Removed a pay change", (rec) => rec.delete(incomeChanges, id));
}

/** Money set aside in savings toward paying off a 0% offer before it ends. */
export async function setPromoSetAside(db: DB, promoId: number, cents: number) {
  if (!Number.isInteger(cents) || cents < 0) throw new Error("Set aside so far: enter an amount of $0 or more.");
  const [p] = await db.select().from(cardPromotions).where(eq(cardPromotions.id, promoId));
  if (!p) throw new Error("That 0% offer no longer exists.");
  return recordChanges(db, "Updated money set aside for a 0% payoff", (rec) => rec.update(cardPromotions, promoId, { setAsideCents: cents }));
}

// ---------------------------------------------------------------- the plan

const BANK_TYPES = new Set(["checking", "savings", "hysa"]);
const fmt = (c: number) => formatMoney(c);

/** Payments marked paid, added up by the due date they're for (only those after `after`, when given). */
function paidByDueDate(list: readonly PaymentMade[], after?: ISODate | null): Record<ISODate, number> {
  const out: Record<ISODate, number> = {};
  for (const p of list) if (!after || p.dueOn > after) out[p.dueOn] = (out[p.dueOn] ?? 0) + p.amountCents;
  return out;
}

export async function loadPlanInput(db: DB, opts: { today?: ISODate; birthYear?: number | null } = {}): Promise<PlanInput> {
  const today = opts.today ?? todayFn();
  const [ov, settings, ret, adjustments, changes] = await Promise.all([
    loadOverview(db, today),
    loadPlanSettings(db),
    loadRetirement(db, fmt, today, { birthYear: opts.birthYear }),
    db.select().from(paycheckAdjustments),
    db.select().from(incomeChanges),
  ]);
  const notes: string[] = [];

  const income = ov.income
    .filter((i) => i.active && (i.netPerPaycheckCents ?? 0) > 0)
    .map((i) => toPlanIncome(i, adjustments, changes, ov.accounts));
  for (const i of ov.income.filter((x) => x.active && x.irregular && (x.netPerPaycheckCents ?? 0) > 0)) {
    notes.push(
      `Your pay from ${i.name} changes from paycheck to paycheck, so the plan counts ${formatMoney(currentNetCents(i, changes, today))} per paycheck, a low, typical amount. When one comes in bigger, enter what you actually got under Setup › Income › Upcoming paychecks, and the extra goes to your next step.`,
    );
  }
  if (ov.income.some((i) => i.active && (i.netPerPaycheckCents ?? 0) > 0 && !i.nextPayday)) {
    notes.push("Add your next payday under Setup › Income so the plan lines up with your real paydays (until then it assumes today).");
  }

  // Values still to add in setup: say what the plan leaves out or estimates (core/stand-ins).
  for (const n of missingValueNotes({
    cards: ov.cards.map((c) => ({ name: c.account.name, apr: c.apr, creditLimitCents: c.creditLimitCents })),
    loans: ov.loans.filter((l) => l.account.balanceCents > 0).map((l) => ({ name: l.account.name, rate: l.rate, monthlyPaymentCents: l.monthlyPaymentCents })),
    bills: ov.recurring.filter((r) => r.active),
  }))
    notes.push(n.text);

  // A bill whose amount isn't added yet is left out (noted above).
  const activeBills = ov.recurring.filter((r): r is typeof r & { amountCents: number } => r.active && r.amountCents != null);
  const cardAccountIds = new Set(ov.cards.map((c) => c.accountId));
  const spending = await estimateSpending(
    db,
    activeBills.map((b) => b.name),
    today,
    settings.spendingMonthlyCents,
  );

  // Dated payments: card statements, loans, and bills paid straight from the bank.
  const scheduled: PlanScheduled[] = [];
  for (const card of ov.cards) {
    // An APR not added yet: the stand-in (noted above).
    const c = { ...card, apr: cardAprOf(card).apr };
    if (!c.dueDay) continue;
    // Paid toward the next due date already: that payment is worked out from the balance before it,
    // and what's been paid comes off (duesBetween). Early payments toward later due dates come off those.
    const paidNext = cardPaidTowardNext({ ...c, balanceCents: c.account.balanceCents }, c.payments, today);
    const bal = paidNext.balanceBeforeCents;
    const paid = { ...paidByDueDate(c.payments, paidNext.dueDate), ...(paidNext.dueDate && paidNext.paidCents > 0 ? { [paidNext.dueDate]: paidNext.paidCents } : {}) };
    const ref = `card:${c.id}`;
    // Later months follow what's owed now, after the payments.
    const balNow = c.account.balanceCents;
    const chargedHere = activeBills.some((b) => b.paidWithAccountId === c.accountId);
    if (bal <= 0 && !chargedHere) continue;
    const payInFull = c.payStrategy === "statement_full";
    // Automatic with only part of the card at 0%: the regular part in full + each 0% part's share.
    const split = c.payStrategy === "split";
    const min = cardMinimumDue({ ...c, balanceCents: bal, today });
    const splitOn = (bill: number, due: ISODate) => Math.min(bal, Math.max(min, splitPaymentCents(c, bill, due, today).totalCents));
    // Later months: the regular part is new spending (counted in everyday spending); the 0% shares still come due.
    const laterSplit = (due: ISODate) => Math.min(Math.max(0, balNow), splitPaymentCents(c, 0, due, today).installmentsCents);
    // Extra paid on top: every month, or once (the payment due by `extraPaymentUntil`). Never more than is owed.
    const extraOn = (due: ISODate) => extraPaymentFor(c, due);
    const laterExtra = c.extraPaymentUntil == null ? (c.extraPaymentCents ?? 0) : 0;
    // A one-time extra for a later due date (the next one was already paid when it was set).
    const laterOnceExtra = (due: ISODate) =>
      c.extraPaymentUntil && c.extraPaymentUntil > due ? { dueOn: c.extraPaymentUntil, cents: extraPaymentFor(c, c.extraPaymentUntil) } : undefined;
    // What's usually bought on the card in a month, when those purchases are paid in full: it belongs to the
    // later bills (the first one is money already spent). A whole card at 0% pays the minimum, so it has none.
    const wholeZero = activePromo(c.promotions, today)?.endsOn != null;
    const usual = (payInFull && !wholeZero) || split ? (spending.byAccount?.[c.accountId] ?? 0) : 0;
    // Purchases from now until the open statement closes will be on it too.
    const boughtBy = (closes: ISODate) => Math.round((usual * Math.max(0, daysBetween(today, closes))) / (365.25 / 12));
    const withExtra = (amount: number | null, due: ISODate) => (amount == null ? null : Math.min(Math.max(bal, amount), amount + extraOn(due)));
    // (A whole card at 0% set to pay in full: if part of it can't be paid off in time, the minimum goes on.)
    const later = (due: ISODate) => (payInFull && !wholeZero ? null : Math.min(Math.max(0, balNow), (split ? laterSplit(due) : min) + laterExtra));
    const extraNote = (due: ISODate) => (extraOn(due) > 0 ? ` + ${formatMoney(extraOn(due))} extra` : "");
    const splitDetail = "Regular balance in full + this month's share of the 0% balance";
    const sp = statementPayment({ ...c, balanceCents: bal, today });
    // A $0 statement: nothing due this cycle; what's on the card now is due after the next statement closes.
    if (c.statementBalanceCents === 0 && c.statementDate) {
      const next = nextStatementAfter(c.statementDate, c.statementDay, c.dueDay, today);
      // Purchases from now until that statement closes will be on it too.
      const toCome = boughtBy(next.closeDate);
      scheduled.push({
        name: c.account.name,
        kind: "card",
        next: next.dueDate,
        frequency: "monthly",
        amountCents: withExtra(bal <= 0 ? null : payInFull ? bal : split ? splitOn(bal, next.dueDate) : min, next.dueDate),
        untilCloseCents: toCome || undefined,
        estimated: bal > 0,
        laterAmountCents: later(next.dueDate),
        minimumCents: min,
        extraCents: extraOn(next.dueDate),
        laterExtraCents: laterExtra,
        laterOnceExtra: laterOnceExtra(next.dueDate),
        usualSpendingCents: usual || undefined,
        detail: `${payInFull ? "About your current balance" : split ? `About: ${splitDetail.toLowerCase()}` : "Estimated minimum"}${extraNote(next.dueDate)}; last statement was $0, next one closes ${formatDate(next.closeDate, { year: false })}`,
        autopay: c.autopay,
        ref,
        paid,
      });
      continue;
    }
    // No statement entered yet: estimate from the current balance.
    const due = sp?.dueDate ?? nextDayOfMonth(today, c.dueDay);
    // Its statement closes at least 3 weeks before it's due: on the closing day when it's known, else about 25 days before.
    const closes = c.statementDay ? lastDueOnOrBefore(addDays(due, -20), c.statementDay) : addDays(due, -25);
    scheduled.push({
      name: c.account.name,
      kind: "card",
      next: due,
      frequency: "monthly",
      amountCents: withExtra(sp ? sp.plannedCents : payInFull ? (bal > 0 ? bal : null) : split ? splitOn(bal, due) : min, due),
      untilCloseCents: (!sp && boughtBy(closes)) || undefined,
      estimated: !sp && bal > 0,
      laterAmountCents: later(due),
      minimumCents: sp ? sp.minimumCents : min,
      extraCents: extraOn(due),
      laterExtraCents: laterExtra,
      laterOnceExtra: laterOnceExtra(due),
      usualSpendingCents: usual || undefined,
      detail:
        (payInFull
          ? sp
            ? "Statement balance"
            : "About your current balance (no statement entered yet)"
          : split
            ? sp
              ? splitDetail
              : `${splitDetail} (estimated, no statement entered yet)`
            : sp
              ? "Minimum due"
              : "Estimated minimum (no statement entered yet)") +
        extraNote(due),
      autopay: c.autopay,
      ref,
      paid,
    });
  }
  for (const l of ov.loans) {
    // A payment not added yet isn't in what you must pay (noted above).
    if (!l.dueDay || l.monthlyPaymentCents == null) continue;
    const next = nextDayOfMonth(today, l.dueDay);
    const paid = paidByDueDate(l.payments);
    // A loan paid off by its last payment still shows that payment, as paid, and nothing after it.
    const paidOff = l.account.balanceCents <= 0;
    if (paidOff && !paid[next]) continue;
    scheduled.push({ name: l.account.name, kind: "loan", next, frequency: "monthly", amountCents: l.monthlyPaymentCents, detail: "Monthly payment", ref: `loan:${l.id}`, paid, ...(paidOff ? { once: true } : {}) });
  }
  const undated: string[] = [];
  for (const b of activeBills) {
    if (b.paidWithAccountId != null && cardAccountIds.has(b.paidWithAccountId)) continue; // on a card statement
    if (!b.nextChargeOn) {
      undated.push(b.name);
      continue;
    }
    scheduled.push({
      name: b.name,
      kind: "bill",
      next: rollForward(b.nextChargeOn, b.frequency as Frequency, today),
      frequency: b.frequency as Frequency,
      amountCents: b.amountCents,
      ref: `bill:${b.id}`,
      paid: paidByDueDate(b.payments),
    });
  }
  if (undated.length) notes.push(`Add a next charge date to ${undated.slice(0, 3).join(", ")}${undated.length > 3 ? ` and ${undated.length - 3} more` : ""} to see ${undated.length === 1 ? "it" : "them"} in your pay-by list.`);

  const recurringExtra = new Map(ov.cards.filter((c) => c.extraPaymentUntil == null && (c.extraPaymentCents ?? 0) > 0).map((c) => [`card:${c.id}`, c.extraPaymentCents ?? 0]));
  const refOf = (id: string) => id.replace(/^(card|loan)-(\d+).*$/, "$1:$2");
  const debts = buildDebts(ov, today).map((d) => ({
    id: String(d.id),
    name: d.name,
    balanceCents: d.balanceCents,
    apr: d.apr,
    minPaymentCents: d.minPaymentCents,
    promoEndsOn: d.promoEndsOn ?? null,
    afterPromoApr: d.afterPromoApr,
    deferredInterestCents: d.deferredInterestCents,
    noExtra: d.noExtra,
    dueDay: d.dueDay ?? null,
    cardName: d.cardName,
    ref: refOf(String(d.id)),
    promoId: d.promoId,
    setAsideCents: d.setAsideCents ?? 0,
    recurringExtraCents: recurringExtra.get(refOf(String(d.id))) ?? 0,
  }));

  const bank = (types: string[]) => {
    const list = ov.accounts.filter((a) => types.includes(a.type) && BANK_TYPES.has(a.type));
    return { balanceCents: list.reduce((s, a) => s + a.balanceCents, 0), minBalanceCents: list.reduce((s, a) => s + (a.minBalanceCents ?? 0), 0), count: list.length };
  };

  // Retirement: match, extra 401(k) room, Roth room.
  const gross = ret.grossAnnualCents;
  const k = ret.k401[0];
  let match: PlanInput["match"] = null;
  let k401: PlanInput["k401"] = null;
  let k401Planned: number | null = null;
  if (k && gross > 0) {
    const current = k.plan.employeePct;
    const target = k.plan.pctForFullMatch;
    if (!k.plan.fullMatch && target > current) {
      match = { accountName: k.account.name, currentPct: current, targetPct: target, monthlyCostCents: Math.round(((target - current) * gross) / 12), missedAnnualCents: k.plan.missedMatchCents };
    }
    if (ret.limit401k.amountCents != null) k401Planned = Math.max(k.plan.employeeAnnualCents, Math.round(Math.max(current, target) * gross));
  }
  const r = ret.roth[0];
  const elig = ret.eligibility.result;
  const yearlyLimitCents = elig ? elig.limitCents : ret.limitIra.amountCents;
  let roth: PlanInput["roth"] = null;
  if (r) {
    roth = {
      accountName: r.account.name,
      rooms: r.taxYears.filter((t) => t.roomLeftCents != null).map((t) => ({ taxYear: t.taxYear, deadline: t.deadline, roomLeftCents: t.roomLeftCents! })),
      yearlyLimitCents,
    };
  } else if (gross > 0 && yearlyLimitCents != null) {
    roth = { accountName: null, rooms: [{ taxYear: ret.year, deadline: `${ret.year + 1}-04-15`, roomLeftCents: yearlyLimitCents }], yearlyLimitCents };
  }
  if (roth && elig?.status === "none") {
    roth.blockedReason = `Your income is over the Roth IRA limit for ${ret.year}, so the plan skips it. A "backdoor" Roth is one way around this; ask a tax professional.`;
  }
  // More 401(k): up to its limit, but only until it and the Roth IRA reach the retirement share of pre-tax pay.
  if (k && k401Planned != null && ret.limit401k.amountCents != null) {
    const limitRoom = Math.max(0, ret.limit401k.amountCents - k401Planned);
    const rothYearly = roth && !roth.blockedReason ? (roth.yearlyLimitCents ?? 0) : 0;
    const shareRoom = Math.max(0, Math.round(settings.retirementPct * gross) - k401Planned - rothYearly);
    const room = Math.min(limitRoom, shareRoom);
    k401 = { accountName: k.account.name, extraMonthlyRoomCents: Math.round(room / 12), ...(shareRoom < limitRoom ? { cappedAtPct: settings.retirementPct } : {}) };
  }
  // HSA: only with an HSA account. Each open tax year's room, and next year's limit for the periods after Jan 1.
  const hsaView = await loadHsa(db, today, opts.birthYear);
  let hsa: PlanInput["hsa"] = null;
  if (hsaView) {
    const thisYear = Number(today.slice(0, 4));
    const current = hsaView.years.find((y) => y.taxYear === thisYear)!;
    if (current.limitCents == null) notes.push(`The ${thisYear} HSA limit isn't in the app yet, so the plan leaves your HSA out.`);
    else {
      const yearlyLimits: Record<number, number> = {};
      for (const y of hsaView.years) if (y.limitCents != null) yearlyLimits[y.taxYear] = y.limitCents;
      if (hsaView.nextYearLimitCents != null) yearlyLimits[hsaView.nextYear] = hsaView.nextYearLimitCents;
      hsa = {
        accountName: hsaView.account.name,
        rooms: hsaView.years.filter((y) => y.limitCents != null).map((y) => ({ taxYear: y.taxYear, deadline: y.deadline, roomLeftCents: Math.max(0, y.limitCents! - y.contributedCents) })),
        yearlyLimits,
      };
      if (current.note) notes.push(`HSA: ${current.note}.`);
      if (opts.birthYear != null && thisYear - opts.birthYear >= 65) notes.push("HSA: once you're on Medicare you can't put money in an HSA. The plan assumes you aren't.");
    }
  }

  return {
    today,
    settings,
    income,
    bills: activeBills.map((b) => {
      const card = b.paidWithAccountId != null ? ov.cards.find((c) => c.accountId === b.paidWithAccountId) : undefined;
      return {
        name: b.name,
        amountCents: b.amountCents,
        frequency: b.frequency as Frequency,
        nextChargeOn: b.nextChargeOn,
        onCard: card?.account.name ?? null,
        onCardRef: card ? `card:${card.id}` : null,
        onCardPaidInFull: card?.payStrategy === "statement_full",
      };
    }),
    spending,
    debts,
    scheduled,
    checking: bank(["checking"]),
    savings: bank(["savings", "hysa"]),
    goals: ov.goals.filter((g) => (g.monthlyContributionCents ?? 0) > 0).map((g) => ({ name: g.name, monthlyCents: g.monthlyContributionCents! })),
    match,
    k401,
    roth,
    hsa,
    notes,
  };
}

export async function loadPlan(db: DB, view: PlanView, opts: { today?: ISODate; birthYear?: number | null } = {}) {
  const input = await loadPlanInput(db, opts);
  return { ...buildPlan(input, view), rothOutlook: rothOutlook(input) };
}

/** Monthly amount to put aside for bills that don't come every month, and the next one due. */
export async function loadSetAside(db: DB, today: ISODate = todayFn()) {
  const ov = await loadOverview(db, today);
  return setAside(
    ov.recurring
      .filter((r): r is typeof r & { amountCents: number } => r.active && r.amountCents != null)
      .map((r) => ({ name: r.name, amountCents: r.amountCents, frequency: r.frequency as Frequency, nextChargeOn: r.nextChargeOn })),
    today,
  );
}
export type { Plan, PlanView } from "@/core/plan";
