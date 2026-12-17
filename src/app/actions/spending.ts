"use server";

import { revalidatePath } from "next/cache";
import { failure, money, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { CATEGORIES } from "@/core/categories";
import { NOT_SPENDING } from "@/core/spending-analysis";
import { setMerchantRule, setOneOff, setPlanAmount, setRowCategory, setRowChoice, updateRows } from "@/services/spending-analysis";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

const isCategory = (v: string) => v in CATEGORIES;

/** A merchant's category, or "not_spending"; an empty rule forgets it. Fields: `key`, `name`, `rule`. */
export async function setMerchantRuleAction(fd: FormData) {
  const key = s(fd, "key");
  const rule = s(fd, "rule");
  if (!key || (rule && rule !== NOT_SPENDING && !isCategory(rule))) return;
  const { db } = await requireProfile();
  await setMerchantRule(db, key, rule ?? null, s(fd, "name") ?? key);
  revalidatePath("/", "layout");
}

/** A flagged purchase: `decision` one_off, normal, or empty (undecided). Fields: `id`, `name`, `decision`. */
export async function setOneOffAction(fd: FormData) {
  const id = Number(fd.get("id"));
  const decision = s(fd, "decision");
  if (!Number.isInteger(id) || (decision && decision !== "one_off" && decision !== "normal")) return;
  const { db } = await requireProfile();
  await setOneOff(db, id, (decision as "one_off" | "normal" | null) ?? null, s(fd, "name") ?? "Purchase");
  revalidatePath("/", "layout");
}

/** Your own monthly amount for a category; the `reset` button goes back to the suggestion. Fields: `accountId`, `category`, `label`, `amount`. */
export async function setPlanAmountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const accountId = Number(fd.get("accountId"));
  const category = s(fd, "category") ?? "";
  const label = s(fd, "label") ?? category;
  if (!Number.isInteger(accountId) || !(isCategory(category) || category === "irregular")) return { error: "Something went wrong. Refresh the page and try again." };
  const reset = fd.get("reset") === "1";
  try {
    const cents = reset ? null : money(fd, "amount");
    if (!reset && cents == null) return { error: `${label}: enter a monthly amount, or use Reset.`, fields: ["amount"] };
    const { db } = await requireProfile();
    await setPlanAmount(db, accountId, category, cents, label);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: reset ? `${label} is back to the suggested amount.` : `${label} saved. Your plan uses it now.` };
}

/** One bank row: `choice` spending, moved, or empty (automatic). Fields: `id`, `choice`. */
export async function setRowChoiceAction(fd: FormData) {
  const id = Number(fd.get("id"));
  const choice = s(fd, "choice");
  if (!Number.isInteger(id) || (choice && choice !== "spending" && choice !== "moved")) return;
  const { db } = await requireProfile();
  await setRowChoice(db, id, (choice as "spending" | "moved" | null) ?? null);
  revalidatePath("/", "layout");
}

/** A bank row's category; `always` applies it to the merchant's other rows too. Fields: `id`, `category`, `always`. */
export async function setRowCategoryAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const id = Number(fd.get("id"));
  const category = s(fd, "category") ?? "";
  if (!Number.isInteger(id) || !isCategory(category)) return { error: "Pick a category.", fields: ["category"] };
  const always = fd.get("always") === "on";
  try {
    const { db } = await requireProfile();
    await setRowCategory(db, id, category, always);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: always ? "Category saved for this merchant." : "Category saved." };
}

/** The selected rows on Spending: `op` category (with `category`) or moved. Fields: `ids` (several), `op`, `category`. */
export async function updateRowsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const ids = fd.getAll("ids").map(Number).filter((n) => Number.isInteger(n));
  const op = s(fd, "op");
  const category = s(fd, "category") ?? "";
  if (ids.length === 0) return { error: "Select at least one row first." };
  if (op === "category" && !isCategory(category)) return { error: "Pick a category for the selected rows.", fields: ["category"] };
  try {
    const { db } = await requireProfile();
    await updateRows(db, ids, op === "category" ? { category } : { choice: "moved" });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  const what = ids.length === 1 ? "1 row" : `${ids.length} rows`;
  return { ok: op === "category" ? `${what} moved to the new category.` : `${what} left out of spending.` };
}
