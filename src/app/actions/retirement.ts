"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { addIraContribution, deleteIraContribution } from "@/services/retirement";

export type ActionState = { error?: string; ok?: string } | undefined;

export async function addIraContributionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const amount = String(fd.get("amount") ?? "").trim();
  if (!amount) return { error: "Enter an amount." };
  try {
    await addIraContribution(db, {
      accountId: Number(fd.get("accountId")),
      date: String(fd.get("date")),
      taxYear: Number(fd.get("taxYear")),
      amountCents: toCents(amount),
    });
  } catch (err) {
    if (err instanceof ZodError) return { error: "Check the amount and date." };
    return { error: err instanceof Error ? err.message : "Could not save." };
  }
  revalidatePath("/", "layout");
  return { ok: "Contribution recorded." };
}

export async function deleteIraContributionAction(fd: FormData) {
  const { db } = await requireProfile();
  await deleteIraContribution(db, Number(fd.get("id")));
  revalidatePath("/", "layout");
}
