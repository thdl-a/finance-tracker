"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { clearBudget, setBudget } from "@/services/budgets";
import { addExpense, deleteExpense, updateExpense, type ExpenseInput } from "@/services/expenses";

export type ActionState = { error?: string; ok?: string } | undefined;

const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};

function message(err: unknown): string {
  if (err instanceof ZodError) return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

function parse(fd: FormData): ExpenseInput {
  const amount = s(fd, "amount");
  return {
    date: s(fd, "date") ?? undefined,
    amountCents: amount === null ? 0 : toCents(amount),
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
    return { error: message(err) };
  }
  revalidatePath("/", "layout");
  return { ok };
}

export async function addExpenseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Expense saved. You can undo it from the sidebar or History.", () => addExpense(db, parse(fd)));
}

export async function updateExpenseAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Expense updated.", () => updateExpense(db, Number(fd.get("id")), parse(fd)));
}

export async function deleteExpenseAction(fd: FormData) {
  const { db } = await requireProfile();
  await deleteExpense(db, Number(fd.get("id")));
  revalidatePath("/", "layout");
}

export async function setBudgetAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const limit = s(fd, "limit");
  const category = s(fd, "category") ?? "";
  return run(limit === null ? "Budget cleared." : "Budget saved.", async () => {
    if (limit === null) await clearBudget(db, category);
    else await setBudget(db, { category, monthlyLimitCents: toCents(limit) });
  });
}

export async function clearBudgetAction(fd: FormData) {
  const { db } = await requireProfile();
  await clearBudget(db, String(fd.get("category")));
  revalidatePath("/", "layout");
}
