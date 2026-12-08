"use server";

import { revalidatePath } from "next/cache";
import { failure, money, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { CATEGORIES } from "@/core/categories";
import { NOT_SPENDING } from "@/core/spending-analysis";
import { setMerchantRule, setOneOff, setPlanAmount } from "@/services/spending-analysis";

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
