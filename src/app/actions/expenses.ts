"use server";

import { revalidatePath } from "next/cache";
import { deleted, failure, money, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { clearBudget, setBudget } from "@/services/budgets";
import { addExpense, deleteExpense, updateExpense, type ExpenseInput } from "@/services/expenses";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

function parse(fd: FormData): ExpenseInput {
  return {
    date: s(fd, "date") ?? undefined,
    amountCents: money(fd, "amount") ?? 0,
    category: s(fd, "category") ?? "other",
    accountId: Number(s(fd, "accountId") ?? NaN),
    description: s(fd, "description"),
    notes: s(fd, "notes"),
  };
}

async function run(ok: string, fn: () => Promise<unknown>): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok };
}

export async function addExpenseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Expense saved. Changed your mind? Use Undo in the sidebar.", () => addExpense(db, parse(fd)));
}

export async function updateExpenseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Expense updated.", () => updateExpense(db, Number(fd.get("id")), parse(fd)));
}

export async function deleteExpenseAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Expense deleted.", () => deleteExpense(db, Number(fd.get("id"))));
  revalidatePath("/", "layout");
  return res;
}

export async function setBudgetAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const category = s(fd, "category") ?? "";
  return run(s(fd, "limit") === null ? "Spending limit removed." : "Spending limit saved.", async () => {
    const limit = money(fd, "limit");
    if (limit === null) await clearBudget(db, category);
    else await setBudget(db, { category, monthlyLimitCents: limit });
  });
}

export async function clearBudgetAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Spending limit removed.", () => clearBudget(db, String(fd.get("category"))));
  revalidatePath("/", "layout");
  return res;
}
