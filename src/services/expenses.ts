/**
 * Manual expenses. They are ordinary `transactions` rows (source "manual"), so spending on a card
 * counts toward reward caps exactly like imported rows. Writes go through change history (undoable).
 * Only manual rows can be edited in full; imported rows can change category or be marked not spending
 * (services/spending-analysis), or be deleted (re-importing would bring them back).
 */
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { DB } from "@/db/client";
import { recordChanges } from "@/db/history";
import { accounts, transactions } from "@/db/schema";
import { CATEGORY_KEYS, categoryLabel } from "@/core/categories";
import { today } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { loadSpendingRows } from "./spending-analysis";

/** Accounts a purchase can be charged to (not loans, retirement or assets). */
export const EXPENSE_ACCOUNT_TYPES = ["credit_card", "checking", "savings", "hysa", "hsa"] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const opt = <T extends z.ZodType>(t: T) => t.nullish().transform((v) => v ?? null);

export const ExpenseInput = z.object({
  date: isoDate.default(() => today()),
  /** Positive = money spent; negative = refund. Never zero. */
  amountCents: z
    .number()
    .int()
    .refine((n) => n !== 0, "Amount can't be zero"),
  category: z.enum(CATEGORY_KEYS as [string, ...string[]]).default("other"),
  accountId: z.number().int(),
  description: opt(z.string().trim().max(120)),
  notes: opt(z.string().trim().max(300)),
});
export type ExpenseInput = z.input<typeof ExpenseInput>;

async function requireExpenseAccount(db: DB, accountId: number) {
  const [a] = await db.select().from(accounts).where(eq(accounts.id, accountId));
  if (!a || a.archived) throw new Error("Choose a card or bank account.");
  if (!(EXPENSE_ACCOUNT_TYPES as readonly string[]).includes(a.type)) throw new Error("Expenses can only be charged to a card or bank account.");
  return a;
}

export async function addExpense(db: DB, input: ExpenseInput) {
  const v = ExpenseInput.parse(input);
  await requireExpenseAccount(db, v.accountId);
  return recordChanges(db, `Added expense: ${v.description || categoryLabel(v.category)} ${formatMoney(v.amountCents)}`, (rec) =>
    rec.insert(transactions, {
      date: v.date,
      amountCents: v.amountCents,
      currency: "USD",
      amountUsdCents: v.amountCents,
      fxRate: 1,
      merchant: v.description,
      description: v.description,
      category: v.category,
      isTransfer: false,
      accountId: v.accountId,
      source: "manual",
      notes: v.notes,
    }),
  );
}

export async function updateExpense(db: DB, id: number, input: ExpenseInput) {
  const v = ExpenseInput.parse(input);
  const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
  if (!row) throw new Error("Expense not found.");
  if (row.source !== "manual") throw new Error("Imported transactions can't be edited. Delete and re-add it instead.");
  await requireExpenseAccount(db, v.accountId);
  return recordChanges(db, `Edited expense: ${v.description || categoryLabel(v.category)} ${formatMoney(v.amountCents)}`, (rec) =>
    rec.update(transactions, id, {
      date: v.date,
      amountCents: v.amountCents,
      amountUsdCents: v.amountCents,
      merchant: v.description,
      description: v.description,
      category: v.category,
      accountId: v.accountId,
      notes: v.notes,
    }),
  );
}

export async function deleteExpense(db: DB, id: number) {
  const [row] = await db.select().from(transactions).where(eq(transactions.id, id));
  if (!row) throw new Error("Expense not found.");
  return recordChanges(db, `Deleted expense: ${row.description || row.merchant || categoryLabel(row.category)} ${formatMoney(row.amountUsdCents)}`, (rec) =>
    rec.delete(transactions, id),
  );
}

export async function listExpenses(db: DB, opts: { from: string; to: string; accountId?: number | null; category?: string | null; q?: string | null }) {
  const q = opts.q?.trim().toLowerCase() || null;
  const all = (await loadSpendingRows(db, { from: opts.from, to: opts.to }))
    .filter((t) => (!opts.accountId || t.accountId === opts.accountId) && (!opts.category || t.category === opts.category))
    .filter((t) => !q || `${t.merchant ?? ""} ${t.description ?? ""} ${t.notes ?? ""}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const rows = all.filter((t) => t.moved == null);
  const moved = all.filter((t) => t.moved != null);

  const byCat = new Map<string, number>();
  let totalCents = 0;
  for (const r of rows) {
    byCat.set(r.category, (byCat.get(r.category) ?? 0) + r.amountUsdCents);
    totalCents += r.amountUsdCents;
  }
  const totalsByCategory = [...byCat.entries()]
    .map(([category, cents]) => ({ category, totalCents: cents }))
    .sort((a, b) => b.totalCents - a.totalCents);
  const movedOutCents = moved.filter((t) => t.amountUsdCents > 0).reduce((s, t) => s + t.amountUsdCents, 0);
  const movedInCents = moved.filter((t) => t.amountUsdCents < 0).reduce((s, t) => s - t.amountUsdCents, 0);
  return { rows, moved, movedOutCents, movedInCents, totalsByCategory, totalCents };
}


/** Accounts the add form can offer. */
export async function expenseAccounts(db: DB) {
  const rows = await db.select().from(accounts).orderBy(asc(accounts.name));
  return rows.filter((a) => !a.archived && (EXPENSE_ACCOUNT_TYPES as readonly string[]).includes(a.type));
}
