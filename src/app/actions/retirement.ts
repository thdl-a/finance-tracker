"use server";

import { revalidatePath } from "next/cache";
import { friendlyError, money, required } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { addIraContribution, deleteIraContribution, saveRothEligibility } from "@/services/retirement";

export type ActionState = { error?: string; ok?: string } | undefined;

export async function addIraContributionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await addIraContribution(db, {
      accountId: Number(fd.get("accountId")),
      date: String(fd.get("date")),
      taxYear: Number(fd.get("taxYear")),
      amountCents: required(money(fd, "amount"), "amount"),
    });
  } catch (err) {
    return { error: friendlyError(err) };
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
  try {
    await saveRothEligibility(db, {
      year: Number(fd.get("year")),
      filingStatus: String(fd.get("filingStatus")) as "single",
      magiCents: required(money(fd, "magi"), "magi"),
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}
