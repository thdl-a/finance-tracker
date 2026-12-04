/**
 * Multi-debt payoff planner: avalanche (highest APR first) vs snowball (smallest balance first).
 * Each month: accrue interest, pay every minimum, then send all leftover budget to the target debt.
 * Minimums freed by paid-off debts roll into the budget automatically (the budget is fixed).
 */
export type Strategy = "avalanche" | "snowball";

export interface Debt {
  id: string | number;
  name: string;
  balanceCents: number;
  apr: number;
  minPaymentCents: number;
  /**
   * Promotional rate: `apr` applies for the first `promoMonths` months, then `afterPromoApr`
   * (e.g. a 0% intro APR ending in 5 months, then 24.99%).
   */
  promoMonths?: number;
  afterPromoApr?: number;
  /**
   * Deferred interest (store-card financing): if any balance is left after `promoMonths`, this
   * much back-interest is added at once.
   */
  deferredInterestCents?: number;
  /** Pay only the minimum (e.g. student loans on income-driven repayment or PSLF). */
  noExtra?: boolean;
}

/**
 * Back-interest charged when deferred-interest financing isn't paid off in time: interest on the
 * original purchase at the retro APR for the whole promo period (simple-interest approximation;
 * issuers accrue daily on the average balance, so the real figure is usually somewhat lower).
 */
export function deferredInterestCharge(originalCents: number, retroApr: number, promoMonthsTotal: number): number {
  return Math.round((originalCents * retroApr * promoMonthsTotal) / 12);
}

/** APR in force during month `m` (1-based) of the plan. */
export function aprForMonth(d: Debt, m: number): number {
  return d.promoMonths != null && d.afterPromoApr != null && m > d.promoMonths ? d.afterPromoApr : d.apr;
}

export interface PayoffResult {
  strategy: Strategy;
  feasible: boolean;
  reason?: string;
  months: number;
  totalInterestCents: number;
  order: { id: Debt["id"]; name: string; paidOffMonth: number }[];
  /** Total remaining balance at the end of each month. */
  timeline: number[];
}

export function orderDebts(debts: Debt[], strategy: Strategy): Debt[] {
  return [...debts].sort((a, b) =>
    strategy === "avalanche"
      ? b.apr - a.apr || a.balanceCents - b.balanceCents
      : a.balanceCents - b.balanceCents || b.apr - a.apr,
  );
}

export function planPayoff(debts: Debt[], monthlyBudgetCents: number, strategy: Strategy, maxMonths = 600): PayoffResult {
  const active = orderDebts(
    debts.filter((d) => d.balanceCents > 0),
    strategy,
  ).map((d) => ({ ...d }));
  const minTotal = active.reduce((s, d) => s + Math.min(d.minPaymentCents, d.balanceCents), 0);
  const base: Omit<PayoffResult, "feasible" | "reason"> = {
    strategy,
    months: 0,
    totalInterestCents: 0,
    order: [],
    timeline: [],
  };

  if (active.length === 0) return { ...base, feasible: true };
  if (monthlyBudgetCents < minTotal) {
    return { ...base, feasible: false, reason: `Budget is below the total minimum payments (${minTotal} cents).` };
  }

  let month = 0;
  let totalInterest = 0;
  const order: PayoffResult["order"] = [];
  const timeline: number[] = [];

  while (active.some((d) => d.balanceCents > 0) && month < maxMonths) {
    month++;
    // 1. Interest (and deferred back-interest when a financing deadline is missed)
    for (const d of active) {
      if (d.balanceCents <= 0) continue;
      if (d.deferredInterestCents && d.promoMonths != null && month === d.promoMonths + 1) {
        d.balanceCents += d.deferredInterestCents;
        totalInterest += d.deferredInterestCents;
      }
      const interest = Math.round((d.balanceCents * aprForMonth(d, month)) / 12);
      d.balanceCents += interest;
      totalInterest += interest;
    }
    // 2. Minimums
    let remaining = monthlyBudgetCents;
    for (const d of active) {
      if (d.balanceCents <= 0) continue;
      const pay = Math.min(d.minPaymentCents, d.balanceCents, remaining);
      d.balanceCents -= pay;
      remaining -= pay;
    }
    // 3. Extra to targets, in strategy order
    for (const d of active) {
      if (remaining <= 0) break;
      if (d.balanceCents <= 0 || d.noExtra) continue;
      const pay = Math.min(d.balanceCents, remaining);
      d.balanceCents -= pay;
      remaining -= pay;
    }
    for (const d of active) {
      if (d.balanceCents <= 0 && !order.some((o) => o.id === d.id)) {
        order.push({ id: d.id, name: d.name, paidOffMonth: month });
      }
    }
    timeline.push(active.reduce((s, d) => s + Math.max(0, d.balanceCents), 0));
  }

  const done = active.every((d) => d.balanceCents <= 0);
  return {
    strategy,
    feasible: done,
    reason: done ? undefined : "Balances do not reach zero within the planning horizon (payments may not cover interest).",
    months: month,
    totalInterestCents: totalInterest,
    order,
    timeline,
  };
}

/**
 * Smallest whole-cent monthly payment that clears a single debt within `months` months
 * (honouring promo APR expiry). Binary search over planPayoff; null if months < 1.
 */
export function paymentToPayOffBy(debt: Debt, months: number): number | null {
  if (months < 1) return null;
  if (debt.balanceCents <= 0) return 0;
  const d: Debt = { ...debt, minPaymentCents: 0 };
  const maxApr = Math.max(debt.apr, debt.afterPromoApr ?? 0);
  let lo = 0;
  let hi = Math.ceil(debt.balanceCents * (1 + maxApr / 12)) + 1; // clears it in month one
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    const r = planPayoff([d], mid, "avalanche", months);
    if (r.feasible && r.months <= months) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

export function compareStrategies(debts: Debt[], monthlyBudgetCents: number) {
  const avalanche = planPayoff(debts, monthlyBudgetCents, "avalanche");
  const snowball = planPayoff(debts, monthlyBudgetCents, "snowball");
  return {
    avalanche,
    snowball,
    interestSavedByAvalancheCents: snowball.totalInterestCents - avalanche.totalInterestCents,
  };
}
