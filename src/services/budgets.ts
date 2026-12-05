/** Category budgets (monthly limits). Writes go through change history (undoable). */
import { and, eq, gte, lte } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { categoryBudgets, transactions } from "@/db/schema";
import { budgetStatuses, type BudgetStatus } from "@/core/budgets";
import { categoryLabel } from "@/core/categories";
import { formatMoney } from "@/core/money";

export const BudgetInput = z.object({
  category: z.string().trim().min(1).max(80),
  monthlyLimitCents: z.number().int().positive("Enter a limit above zero (or clear the budget)"),
});

/** Set (insert or update) a category's monthly limit. */
export async function setBudget(db: DB, input: z.input<typeof BudgetInput>) {
  const v = BudgetInput.parse(input);
  return recordChanges(db, `Set ${categoryLabel(v.category)} budget to ${formatMoney(v.monthlyLimitCents)}/mo`, async (rec) => {
    // Look up inside the write transaction so two quick saves can't both insert the same category.
    const [existing] = await rec.tx.select().from(categoryBudgets).where(eq(categoryBudgets.category, v.category));
    return existing
      ? rec.update(categoryBudgets, existing.id, { monthlyLimitCents: v.monthlyLimitCents, active: true })
      : rec.insert(categoryBudgets, { category: v.category, monthlyLimitCents: v.monthlyLimitCents, active: true });
  });
}

export async function clearBudget(db: DB, category: string) {
  const [existing] = await db.select().from(categoryBudgets).where(eq(categoryBudgets.category, category));
  if (!existing) return { result: undefined, batchId: 0 };
  return recordChanges(db, `Cleared ${categoryLabel(category)} budget`, (rec) => rec.delete(categoryBudgets, existing.id));
}

/** Spending per category for a `YYYY-MM` month (non-transfer, imported and manual). */
export async function monthSpending(db: DB, month: string) {
  const rows = await db
    .select({ category: transactions.category, cents: transactions.amountUsdCents })
    .from(transactions)
    .where(and(gte(transactions.date, `${month}-01`), lte(transactions.date, `${month}-31`), eq(transactions.isTransfer, false)));
  const byCat = new Map<string, number>();
  for (const r of rows) byCat.set(r.category, (byCat.get(r.category) ?? 0) + r.cents);
  return byCat;
}

/** Active budgets with this month's progress, most used first. */
export async function loadBudgetStatuses(db: DB, month: string): Promise<BudgetStatus[]> {
  const [budgets, spent] = await Promise.all([
    db.select().from(categoryBudgets).where(eq(categoryBudgets.active, true)),
    monthSpending(db, month),
  ]);
  return budgetStatuses(budgets, spent).sort((a, b) => b.ratio - a.ratio);
}
