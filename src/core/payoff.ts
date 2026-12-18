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
   * Deferred interest (store-card financing): if any balance is left after the last promo month's
   * payment (month `promoMonths`), this much back-interest is added at once.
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

/**
 * Length of a deferred-interest deal, for the back-interest estimate. Uses the purchase (or promo
 * start) date when known; otherwise rounds the months left up to the usual store-financing terms,
 * since counting only the months left would understate the charge.
 */
export function deferredPromoMonths(o: { purchasedOn?: string | null; startsOn?: string | null; endsOn: string; today: string }, monthsBetween: (a: string, b: string) => number): number {
  const from = o.purchasedOn ?? o.startsOn;
  if (from) return Math.max(1, monthsBetween(from, o.endsOn));
  const left = Math.max(1, monthsBetween(o.today, o.endsOn) + 1);
  return [6, 12, 18, 24, 36, 48, 60].find((t) => t >= left) ?? left;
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
  /** The first debt that gets more than its minimum (none when the budget never leaves anything extra). */
  firstExtra?: { id: Debt["id"]; name: string };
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
  let firstExtra: PayoffResult["firstExtra"];
  const timeline: number[] = [];

  while (active.some((d) => d.balanceCents > 0) && month < maxMonths) {
    month++;
    // Avalanche follows the rate in force this month, so a 0% promo moves up the queue when it ends.
    if (strategy === "avalanche") active.sort((a, b) => aprForMonth(b, month) - aprForMonth(a, month) || a.balanceCents - b.balanceCents);
    // 1. Interest
    for (const d of active) {
      if (d.balanceCents <= 0) continue;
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
      firstExtra ??= { id: d.id, name: d.name };
      d.balanceCents -= pay;
      remaining -= pay;
    }
    // 4. Deferred back-interest when the last promo month's payment didn't clear the balance
    for (const d of active) {
      if (d.balanceCents > 0 && d.deferredInterestCents && d.promoMonths != null && month === Math.max(1, d.promoMonths)) {
        d.balanceCents += d.deferredInterestCents;
        totalInterest += d.deferredInterestCents;
      }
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
    firstExtra,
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

/**
 * Both orders at the same budget. Highest rate first usually costs less interest, but not always: while a
 * 0% rate runs it ranks last, so clearing that balance early (often the smallest) can win.
 */
export function compareStrategies(debts: Debt[], monthlyBudgetCents: number) {
  const avalanche = planPayoff(debts, monthlyBudgetCents, "avalanche");
  const snowball = planPayoff(debts, monthlyBudgetCents, "snowball");
  const saved = snowball.totalInterestCents - avalanche.totalInterestCents;
  // The cheaper order that actually finishes; a tie goes to highest rate first.
  const cheapest: Strategy | null = avalanche.feasible && (!snowball.feasible || saved >= 0) ? "avalanche" : snowball.feasible ? "snowball" : null;
  return {
    avalanche,
    snowball,
    cheapest,
    interestSavedByAvalancheCents: saved,
  };
}
