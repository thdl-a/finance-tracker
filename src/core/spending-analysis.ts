/**
 * Spending analysis: from a few months of one account's transactions, a realistic monthly amount per
 * category that doesn't jump for a one-off and leaves room for categories that swing.
 *
 * Rules (also shown to the user on the Debit spending tab):
 * - Only full calendar months count, between the account's first and last transaction, never the current
 *   month; the last 6 at most. A month with nothing in a category counts as $0.
 * - Left out: money coming in, transfers and card payments, bills on the Bills page, rent/mortgage/loan
 *   payments, and merchants marked "Not spending".
 * - Typical = the median month. A category that swings (a month more than 25% away from typical) plans
 *   for the 75th percentile; a steady one plans at typical. Rounded up to $5.
 * - Rising 3 months in a row (and 20%+ overall): plan for at least the latest month.
 * - A big purchase ($100+, 3× the category's other purchases) from a merchant that doesn't repeat is a possible one-off. It counts as normal until marked one-off;
 *   then it moves to "Irregular", spread over the months.
 * - Categories under $15 a month are folded into "Everything else".
 */
import { containsWord } from "./bills";
import { addDays, addMonths, type ISODate } from "./dates";
import { guessMerchantCategory, merchantKey } from "./merchant-categories";

export interface AnalysisTxn {
  id: number;
  date: ISODate;
  /** Positive = money out. */
  amountCents: number;
  merchant: string | null;
  description: string | null;
  category: string;
  isTransfer: boolean;
}

/** A merchant's own rule: a category, or left out as not spending. */
export type MerchantRule = string | "not_spending";
export const NOT_SPENDING = "not_spending";

export interface AnalysisOptions {
  today: ISODate;
  /** Names of bills on the Bills page (counted there, not here). */
  billNames?: string[];
  /** Names that mark rent, mortgage or loan payments (lenders, loan names). */
  payeeNames?: string[];
  /** Rent, mortgage and loan payment amounts: a payment within $1 of one is left out. */
  fixedPaymentsCents?: number[];
  /** By `merchantKey`. */
  merchantRules?: Record<string, MerchantRule>;
  /** By transaction id: confirmed one-off, or confirmed normal (not asked again). */
  oneOffs?: Record<string, "one_off" | "normal">;
  /** Your own monthly amount per category (and "irregular"), in place of the suggestion. */
  overrides?: Record<string, number>;
}

export type Trend = "steady" | "swings" | "rising" | "falling";

export interface CategoryRow {
  category: string;
  /** One total per month in `months`. */
  monthly: number[];
  minCents: number;
  maxCents: number;
  typicalCents: number;
  suggestedCents: number;
  /** Your own amount when set, otherwise the suggestion. */
  plannedCents: number;
  overridden: boolean;
  trend: Trend;
  merchants: { key: string; name: string; totalCents: number; count: number }[];
}

export interface OneOff {
  id: number;
  date: ISODate;
  merchant: string;
  amountCents: number;
  category: string;
  /** "pending": flagged, counted as normal until you decide. */
  status: "pending" | "one_off";
}

export interface SpendingAnalysis {
  /** Full months used, oldest first ("2026-09"). */
  months: string[];
  /** Fewer than 3 full months: an early estimate. */
  early: boolean;
  rows: CategoryRow[];
  irregular: { items: OneOff[]; suggestedCents: number; plannedCents: number; overridden: boolean };
  /** Flagged one-offs still waiting for a decision. */
  pending: OneOff[];
  totalCents: number;
  /** What was left out, for the "not counted" line. */
  leftOut: { transfers: number; moneyIn: number; bills: number; payments: number; notSpending: number };
}

const MAX_MONTHS = 6;
const SMALL_CENTS = 1_500;
/** Days of slack at either end of a month: a statement rarely has a purchase on the 1st. */
const EDGE_DAYS = 4;
const ONE_OFF_MIN_CENTS = 10_000;

export const median = (xs: number[]) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
};

/** Linear-interpolated percentile (p in 0..1). */
export const percentile = (xs: number[], p: number) => {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return Math.round(s[lo] + (s[hi] - s[lo]) * (pos - lo));
};

const roundUp5 = (cents: number) => (cents <= 0 ? 0 : Math.ceil(cents / 500) * 500);
const monthOf = (d: ISODate) => d.slice(0, 7);
const lastDayOf = (month: string) => addDays(addMonths(`${month}-01`, 1), -1);

/** Full calendar months covered by the transactions, before the current month; the latest `MAX_MONTHS`. */
export function fullMonths(dates: ISODate[], today: ISODate): string[] {
  if (dates.length === 0) return [];
  const sorted = [...dates].sort();
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const out: string[] = [];
  for (let m = monthOf(first); m < monthOf(today); m = monthOf(addMonths(`${m}-01`, 1))) {
    const start = `${m}-01`;
    if (first > addDays(start, EDGE_DAYS - 1)) continue;
    if (last < addDays(lastDayOf(m), -(EDGE_DAYS - 1))) continue;
    out.push(m);
  }
  return out.slice(-MAX_MONTHS);
}

/** A category's suggestion and trend from its monthly totals (oldest first). */
export function suggestFor(monthly: number[]): { typicalCents: number; suggestedCents: number; trend: Trend } {
  const typical = median(monthly);
  const max = Math.max(...monthly);
  const min = Math.min(...monthly);
  const swings = monthly.length > 1 && (max - typical > typical * 0.25 || typical - min > typical * 0.25);
  let suggested = swings ? Math.max(typical, percentile(monthly, 0.75)) : typical;
  let trend: Trend = swings ? "swings" : "steady";
  if (monthly.length >= 3) {
    const [a, b, c] = monthly.slice(-3);
    if (a < b && b < c && c >= a * 1.2) {
      trend = "rising";
      suggested = Math.max(suggested, c);
    } else if (a > b && b > c && c <= a * 0.8) trend = "falling";
  }
  return { typicalCents: typical, suggestedCents: roundUp5(suggested), trend };
}

export function analyzeSpending(txns: AnalysisTxn[], opts: AnalysisOptions): SpendingAnalysis {
  const months = fullMonths(
    txns.map((t) => t.date),
    opts.today,
  );
  const inWindow = new Set(months);
  const rules = opts.merchantRules ?? {};
  const decisions = opts.oneOffs ?? {};
  const overrides = opts.overrides ?? {};
  const bills = (opts.billNames ?? []).map((n) => n.toLowerCase().trim()).filter((n) => n.length >= 3);
  const payees = (opts.payeeNames ?? []).map((n) => n.toLowerCase().trim()).filter((n) => n.length >= 3);
  const fixed = opts.fixedPaymentsCents ?? [];
  const leftOut = { transfers: 0, moneyIn: 0, bills: 0, payments: 0, notSpending: 0 };

  // ---- what counts, and its category
  type Row = AnalysisTxn & { key: string; name: string; cat: string; month: string };
  const rows: Row[] = [];
  for (const t of txns) {
    const month = monthOf(t.date);
    if (!inWindow.has(month)) continue;
    if (t.isTransfer) {
      leftOut.transfers++;
      continue;
    }
    if (t.amountCents <= 0) {
      leftOut.moneyIn++;
      continue;
    }
    const key = merchantKey(t.merchant || t.description);
    const rule = rules[key];
    if (rule === NOT_SPENDING) {
      leftOut.notSpending++;
      continue;
    }
    const text = `${t.merchant ?? ""} ${t.description ?? ""}`.toLowerCase();
    if (bills.some((n) => containsWord(text, n))) {
      leftOut.bills++;
      continue;
    }
    if (payees.some((n) => containsWord(text, n)) || (t.amountCents >= 5_000 && fixed.some((f) => Math.abs(f - t.amountCents) <= 100))) {
      leftOut.payments++;
      continue;
    }
    const cat = rule ?? (t.category && t.category !== "other" ? t.category : guessMerchantCategory(`${t.merchant ?? ""} ${t.description ?? ""}`));
    rows.push({ ...t, key, name: t.merchant || t.description || "Unknown", cat, month });
  }

  // ---- possible one-offs: big, much bigger than usual for the category, from a merchant that doesn't repeat
  const amountsByCat = new Map<string, number[]>();
  const monthsByMerchant = new Map<string, Set<string>>();
  for (const r of rows) {
    amountsByCat.set(r.cat, [...(amountsByCat.get(r.cat) ?? []), r.amountCents]);
    monthsByMerchant.set(r.key, (monthsByMerchant.get(r.key) ?? new Set()).add(r.month));
  }
  /** The usual purchase in a category, not counting this one. null = nothing else to compare with. */
  const usualWithout = (cat: string, amount: number) => {
    const xs = [...(amountsByCat.get(cat) ?? [])];
    xs.splice(xs.indexOf(amount), 1);
    return xs.length ? median(xs) : null;
  };
  const flagged: OneOff[] = [];
  const oneOffIds = new Set<number>();
  for (const r of rows) {
    const decision = decisions[String(r.id)];
    if (decision === "normal") continue;
    const otherMonths = [...(monthsByMerchant.get(r.key) ?? [])].filter((m) => m !== r.month).length;
    const usual = usualWithout(r.cat, r.amountCents);
    const candidate = r.amountCents >= ONE_OFF_MIN_CENTS && (usual == null || r.amountCents >= 3 * usual) && otherMonths < 2;
    // A one-off you confirmed stays one, even if the rule would no longer flag it.
    if (decision === "one_off" || candidate) {
      const item: OneOff = { id: r.id, date: r.date, merchant: r.name, amountCents: r.amountCents, category: r.cat, status: decision === "one_off" ? "one_off" : "pending" };
      flagged.push(item);
      if (item.status === "one_off") oneOffIds.add(r.id);
    }
  }

  // ---- monthly totals per category, $0 for a month with nothing
  const totals = new Map<string, number[]>();
  const merchants = new Map<string, Map<string, { key: string; name: string; totalCents: number; count: number }>>();
  for (const r of rows) {
    if (oneOffIds.has(r.id)) continue;
    const series = totals.get(r.cat) ?? months.map(() => 0);
    series[months.indexOf(r.month)] += r.amountCents;
    totals.set(r.cat, series);
    const byKey = merchants.get(r.cat) ?? new Map();
    const m = byKey.get(r.key) ?? { key: r.key, name: r.name, totalCents: 0, count: 0 };
    m.totalCents += r.amountCents;
    m.count++;
    byKey.set(r.key, m);
    merchants.set(r.cat, byKey);
  }

  // ---- small categories fold into "Everything else"
  for (const [cat, series] of [...totals]) {
    if (cat === "other" || median(series) >= SMALL_CENTS) continue;
    const other = totals.get("other") ?? months.map(() => 0);
    totals.set("other", other.map((v, i) => v + series[i]));
    totals.delete(cat);
    const into = merchants.get("other") ?? new Map();
    for (const [k, m] of merchants.get(cat) ?? []) into.set(k, m);
    merchants.set("other", into);
    merchants.delete(cat);
  }

  const out: CategoryRow[] = [...totals].map(([category, monthly]) => {
    const s = suggestFor(monthly);
    const own = overrides[category];
    return {
      category,
      monthly,
      minCents: Math.min(...monthly),
      maxCents: Math.max(...monthly),
      ...s,
      plannedCents: own ?? s.suggestedCents,
      overridden: own != null,
      merchants: [...(merchants.get(category)?.values() ?? [])].sort((a, b) => b.totalCents - a.totalCents),
    };
  });
  // Biggest first; "Everything else" last.
  out.sort((a, b) => (a.category === "other" ? 1 : b.category === "other" ? -1 : b.plannedCents - a.plannedCents));

  const items = flagged.filter((f) => f.status === "one_off");
  const irregularSuggested = months.length ? roundUp5(items.reduce((s, f) => s + f.amountCents, 0) / months.length) : 0;
  const irregularPlanned = overrides.irregular ?? irregularSuggested;
  return {
    months,
    early: months.length < 3,
    rows: out,
    irregular: { items, suggestedCents: irregularSuggested, plannedCents: irregularPlanned, overridden: overrides.irregular != null },
    pending: flagged.filter((f) => f.status === "pending").sort((a, b) => b.amountCents - a.amountCents),
    totalCents: out.reduce((s, r) => s + r.plannedCents, 0) + irregularPlanned,
    leftOut,
  };
}
