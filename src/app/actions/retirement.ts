"use server";

import { revalidatePath } from "next/cache";
import { deleted, failure, money, required } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { addIraContribution, deleteIraContribution, saveRothEligibility } from "@/services/retirement";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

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
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Contribution recorded." };
}

export async function deleteIraContributionAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Contribution removed.", () => deleteIraContribution(db, Number(fd.get("id"))));
  revalidatePath("/", "layout");
  return res;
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
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Saved." };
}
