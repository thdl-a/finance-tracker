"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { addIraContribution, deleteIraContribution, saveRothEligibility } from "@/services/retirement";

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

export async function saveRothEligibilityAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const magi = String(fd.get("magi") ?? "").trim();
  if (!magi) return { error: "Enter your estimated MAGI." };
  try {
    await saveRothEligibility(db, {
      year: Number(fd.get("year")),
      filingStatus: String(fd.get("filingStatus")) as "single",
      magiCents: toCents(magi),
    });
  } catch (err) {
    if (err instanceof ZodError) return { error: "Check the filing status and income." };
    return { error: err instanceof Error ? err.message : "Could not save." };
  }
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}
