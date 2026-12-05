/** Category budgets: this month's spending against monthly limits. */
export interface BudgetStatus {
  category: string;
  limitCents: number;
  spentCents: number;
  /** spent / limit (can exceed 1). */
  ratio: number;
  over: boolean;
  remainingCents: number;
}

export function budgetStatuses(budgets: { category: string; monthlyLimitCents: number }[], spentByCategory: Map<string, number>): BudgetStatus[] {
  return budgets.map((b) => {
    // Refunds larger than spending leave a negative net; count that as nothing spent.
    const spentCents = Math.max(0, spentByCategory.get(b.category) ?? 0);
    return {
      category: b.category,
      limitCents: b.monthlyLimitCents,
      spentCents,
      ratio: b.monthlyLimitCents > 0 ? spentCents / b.monthlyLimitCents : 0,
      over: spentCents > b.monthlyLimitCents,
      remainingCents: b.monthlyLimitCents - spentCents,
    };
  });
}

/** Budgets that are over or at least 80% used, most used first. */
export function budgetsNeedingAttention(statuses: BudgetStatus[], max = 3): BudgetStatus[] {
  return statuses
    .filter((s) => s.ratio >= 0.8)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, max);
}
