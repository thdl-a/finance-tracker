/**
 * Debit spending: the spending analysis (core/spending-analysis) run on a checking account's imported
 * transactions, with the choices you make on the Debit spending tab (merchant rules, one-offs, your own
 * amounts). Choices live in app_settings as JSON, and every change can be undone.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, appSettings, housing, loans, recurringExpenses, transactions } from "@/db/schema";
import { categoryLabel } from "@/core/categories";
import { today as todayFn, type ISODate } from "@/core/dates";
import { merchantKey } from "@/core/merchant-categories";
import { analyzeSpending, NOT_SPENDING, type MerchantRule, type SpendingAnalysis } from "@/core/spending-analysis";

const RULES_KEY = "spending.merchantRules";
const ONE_OFFS_KEY = "spending.oneOffs";
const OVERRIDES_KEY = "spending.planOverrides";

/** Account types a debit card spends from. */
export const DEBIT_TYPES = ["checking"] as const;

/** Transactions brought in from the bank (a CSV file or bank sync), as opposed to typed in. */
export const IMPORTED_SOURCES: ("csv" | "simplefin")[] = ["csv", "simplefin"];

type Json = Record<string, unknown>;

async function loadJson<T extends Json>(db: DB, key: string): Promise<T> {
  const [row] = await db.select().from(appSettings).where(eq(appSettings.key, key));
  try {
    const v = row ? JSON.parse(row.value) : {};
    return (v && typeof v === "object" && !Array.isArray(v) ? v : {}) as T;
  } catch {
    return {} as T;
  }
}

async function writeJson(rec: Parameters<Parameters<typeof recordChanges>[2]>[0], key: string, value: Json) {
  const text = JSON.stringify(value);
  const [row] = await rec.tx.select().from(appSettings).where(eq(appSettings.key, key));
  return row ? rec.update(appSettings, key, { value: text }) : rec.insert(appSettings, { key, value: text });
}

export const loadMerchantRules = (db: DB) => loadJson<Record<string, MerchantRule>>(db, RULES_KEY);
const loadOneOffs = (db: DB) => loadJson<Record<string, "one_off" | "normal">>(db, ONE_OFFS_KEY);
const loadOverrides = (db: DB) => loadJson<Record<string, Record<string, number>>>(db, OVERRIDES_KEY);

/**
 * Checking accounts, with how many imported transactions each has (most first). Only imported bank files
 * count: they cover every day, so full months can be told apart. Spending added by hand stays in the
 * plan's general average.
 */
export async function debitAccounts(db: DB) {
  const rows = await db.select().from(accounts).where(and(eq(accounts.type, "checking"), eq(accounts.archived, false))).orderBy(asc(accounts.name));
  const txns = await db.select({ accountId: transactions.accountId }).from(transactions).where(inArray(transactions.source, IMPORTED_SOURCES));
  const count = new Map<number, number>();
  for (const t of txns) if (t.accountId != null) count.set(t.accountId, (count.get(t.accountId) ?? 0) + 1);
  return rows.map((a) => ({ id: a.id, name: a.name, txnCount: count.get(a.id) ?? 0 })).sort((a, b) => b.txnCount - a.txnCount);
}

/** What marks rent, mortgage and loan payments, so they aren't counted as spending. */
async function paymentsToLeaveOut(db: DB) {
  const [loanRows, acctRows, home, bills] = await Promise.all([
    db.select().from(loans),
    db.select().from(accounts),
    db.select().from(housing).limit(1),
    db.select().from(recurringExpenses).where(eq(recurringExpenses.active, true)),
  ]);
  const byId = new Map(acctRows.map((a) => [a.id, a]));
  const payeeNames = loanRows.flatMap((l) => [byId.get(l.accountId)?.name, byId.get(l.accountId)?.institution]).filter((n): n is string => !!n);
  const fixed = loanRows.flatMap((l) => (l.monthlyPaymentCents ? [l.monthlyPaymentCents, l.monthlyPaymentCents + l.extraPaymentCents] : []));
  const h = home[0];
  if (h?.mode === "rent" && h.monthlyRentCents) fixed.push(h.monthlyRentCents);
  if (h?.mode === "own" && h.escrowMonthlyCents) {
    const mortgage = loanRows.find((l) => l.id === h.mortgageLoanId);
    if (mortgage?.monthlyPaymentCents) fixed.push(mortgage.monthlyPaymentCents + h.escrowMonthlyCents);
  }
  return { payeeNames, fixedPaymentsCents: [...new Set(fixed)], billNames: bills.map((b) => b.name) };
}

/** The analysis for one checking account (the busiest one when none is given). */
export async function loadDebitAnalysis(db: DB, accountId?: number | null, today: ISODate = todayFn()) {
  const list = await debitAccounts(db);
  const account = list.find((a) => a.id === accountId) ?? list[0];
  if (!account) return { accounts: list, account: null, analysis: null };
  return { accounts: list, account, analysis: await analyzeAccount(db, account.id, today) };
}

async function analyzeAccount(db: DB, accountId: number, today: ISODate): Promise<SpendingAnalysis> {
  const [rows, leaveOut, merchantRules, oneOffs, overrides] = await Promise.all([
    db.select().from(transactions).where(and(eq(transactions.accountId, accountId), inArray(transactions.source, IMPORTED_SOURCES))),
    paymentsToLeaveOut(db),
    loadMerchantRules(db),
    loadOneOffs(db),
    loadOverrides(db),
  ]);
  return analyzeSpending(
    rows.map((t) => ({ id: t.id, date: t.date, amountCents: t.amountUsdCents, merchant: t.merchant, description: t.description, category: t.category, isTransfer: t.isTransfer })),
    { today, ...leaveOut, merchantRules, oneOffs, overrides: overrides[String(accountId)] ?? {} },
  );
}

/** Debit spending for the plan: the analysis total of every checking account with at least one full month. */
export async function debitSpending(db: DB, today: ISODate = todayFn()) {
  const list = await debitAccounts(db);
  const parts: { accountId: number; name: string; totalCents: number; months: string[] }[] = [];
  for (const a of list) {
    if (a.txnCount === 0) continue;
    const analysis = await analyzeAccount(db, a.id, today);
    if (analysis.months.length > 0) parts.push({ accountId: a.id, name: a.name, totalCents: analysis.totalCents, months: analysis.months });
  }
  return { totalCents: parts.reduce((s, p) => s + p.totalCents, 0), parts };
}

// ---------------------------------------------------------------- choices

/**
 * A merchant's category ("not_spending" leaves it out). Its transactions already imported move to that
 * category too, so the Spending tab and limits agree. `null` forgets the rule.
 */
export async function setMerchantRule(db: DB, key: string, rule: MerchantRule | null, name: string) {
  const k = merchantKey(key);
  if (!k) throw new Error("That merchant has no name to remember.");
  const rules = await loadMerchantRules(db);
  if (rule == null) delete rules[k];
  else rules[k] = rule;
  const matching = rule && rule !== NOT_SPENDING ? (await db.select().from(transactions)).filter((t) => merchantKey(t.merchant || t.description) === k && t.category !== rule) : [];
  const label = rule == null ? `Forgot the rule for ${name}` : rule === NOT_SPENDING ? `${name}: not spending` : `${name}: always ${categoryLabel(rule)}`;
  return recordChanges(db, label, async (rec) => {
    await writeJson(rec, RULES_KEY, rules);
    for (const t of matching) await rec.update(transactions, t.id, { category: rule! });
  });
}

/** A flagged purchase: a one-off (moved to Irregular), normal spending (not asked again), or undecided (`null`). */
export async function setOneOff(db: DB, transactionId: number, decision: "one_off" | "normal" | null, name: string) {
  const all = await loadOneOffs(db);
  if (decision == null) delete all[String(transactionId)];
  else all[String(transactionId)] = decision;
  return recordChanges(db, decision === "one_off" ? `${name}: one-off` : decision === "normal" ? `${name}: normal spending` : `${name}: undecided`, (rec) => writeJson(rec, ONE_OFFS_KEY, all));
}

/** Your own monthly amount for a category (or "irregular") of one account; `null` goes back to the suggestion. */
export async function setPlanAmount(db: DB, accountId: number, category: string, cents: number | null, label: string) {
  const all = await loadOverrides(db);
  const mine = { ...(all[String(accountId)] ?? {}) };
  if (cents == null) delete mine[category];
  else mine[category] = cents;
  all[String(accountId)] = mine;
  return recordChanges(db, cents == null ? `${label}: back to the suggestion` : `${label}: plan for your own amount`, (rec) => writeJson(rec, OVERRIDES_KEY, all));
}
