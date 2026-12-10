/**
 * Paychecks split across bank accounts, the way payroll sites do it: up to two accounts get a fixed
 * amount or a percentage of take-home pay, and the main account gets whatever is left. Pure.
 */
import { formatMoney } from "./money";

/** Every form field the deposit split submits (the setup wizard saves exactly these). Not in the client component: server code reads it. */
export const DEPOSIT_FIELD_NAMES = ["depositAccountId", "deposit2Account", "deposit2By", "deposit2Value", "deposit3Account", "deposit3By", "deposit3Value"];

/** One account a paycheck is split into, besides the main one. Exactly one of `amountCents` or `pct` is set. */
export interface DepositSplit {
  name: string;
  /** Lands in savings (a savings or high-yield savings account), not checking. */
  toSavings: boolean;
  amountCents?: number | null;
  /** Share of take-home pay, 0.2 = 20%. */
  pct?: number | null;
}

export interface DepositPlan {
  /** The main account (gets the rest). Null name = not chosen yet, counted as checking. */
  main: { name: string | null; toSavings: boolean };
  splits: DepositSplit[];
}

export interface DepositPart {
  name: string | null;
  toSavings: boolean;
  amountCents: number;
  main: boolean;
}

/**
 * Where one paycheck goes. Each split takes its percentage of take-home pay or its fixed amount, in
 * order, never more than is left; the main account gets the rest. A short paycheck therefore shrinks
 * the main account's share first, as payroll does.
 */
export function splitPaycheck(netCents: number, plan: DepositPlan): DepositPart[] {
  let left = Math.max(0, netCents);
  const parts: DepositPart[] = [];
  for (const s of plan.splits) {
    const want = s.pct != null ? Math.round(netCents * s.pct) : (s.amountCents ?? 0);
    const x = Math.max(0, Math.min(left, want));
    left -= x;
    parts.push({ name: s.name, toSavings: s.toSavings, amountCents: x, main: false });
  }
  parts.unshift({ name: plan.main.name, toSavings: plan.main.toSavings, amountCents: left, main: true });
  return parts;
}

/** The part of a paycheck that lands in savings. */
export function toSavingsCents(netCents: number, plan: DepositPlan | null | undefined): number {
  if (!plan || (plan.splits.length === 0 && !plan.main.toSavings)) return 0;
  return splitPaycheck(netCents, plan)
    .filter((p) => p.toSavings)
    .reduce((s, p) => s + p.amountCents, 0);
}

/** "20%" or "$200.00". */
export function splitLabel(s: Pick<DepositSplit, "amountCents" | "pct">): string {
  return s.pct != null ? `${+(s.pct * 100).toFixed(2)}%` : formatMoney(s.amountCents ?? 0);
}

/** One row of the split as entered (the second or third account). */
export interface SplitRow {
  accountId: number | null;
  amountCents: number | null;
  pct: number | null;
}

/**
 * What's wrong with a split as entered, as a sentence and the form field to fix (`deposit2Value`…), or
 * null. Rows are the second and third accounts; `n` in the field names is 2 or 3.
 */
export function splitProblem(netCents: number, mainId: number | null, rows: SplitRow[]): { message: string; field: string } | null {
  const which = (i: number) => (i === 0 ? "second" : "third");
  const used = rows.map((r, i) => ({ ...r, n: i + 2, i })).filter((r) => r.accountId != null || r.amountCents != null || r.pct != null);
  if (used.length === 0) return null;
  if (mainId == null) return { message: "Deposited into: pick the main account first. It gets whatever isn't split off.", field: "depositAccountId" };
  const seen = new Set<number>([mainId]);
  for (const r of used) {
    if (r.accountId == null) return { message: `Pick the ${which(r.i)} account, or clear its amount.`, field: `deposit${r.n}Account` };
    if (seen.has(r.accountId)) return { message: `The ${which(r.i)} account is already in this split. Pick a different one.`, field: `deposit${r.n}Account` };
    seen.add(r.accountId);
    if (r.amountCents == null && r.pct == null) return { message: `Enter how much goes to the ${which(r.i)} account, as dollars or a percentage.`, field: `deposit${r.n}Value` };
    if ((r.amountCents ?? 0) < 0 || (r.pct ?? 0) < 0 || (r.amountCents === 0 && r.pct == null) || r.pct === 0)
      return { message: `The ${which(r.i)} account's amount must be more than 0.`, field: `deposit${r.n}Value` };
    if (r.pct != null && r.pct >= 1) return { message: `The ${which(r.i)} account's percentage must be less than 100%.`, field: `deposit${r.n}Value` };
  }
  const takenCents = used.reduce((s, r) => s + (r.pct != null ? Math.round(netCents * r.pct) : (r.amountCents ?? 0)), 0);
  const pctTotal = used.reduce((s, r) => s + (r.pct ?? 0), 0);
  if (pctTotal >= 1 || (netCents > 0 && takenCents >= netCents)) {
    const last = used[used.length - 1];
    return {
      message: `The other accounts take all of your ${formatMoney(netCents)} take-home pay, so nothing is left for the main account. Lower them, or make one of them the main account.`,
      field: `deposit${last.n}Value`,
    };
  }
  return null;
}
