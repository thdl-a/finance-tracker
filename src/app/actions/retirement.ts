"use server";

import { revalidatePath } from "next/cache";
import { deleted, failure, FieldError, money, required } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { addIraContribution, deleteIraContribution, saveRothEligibility } from "@/services/retirement";
import { loadHsaSettings, saveHsaSettings } from "@/services/plan";
import { openIraTaxYears } from "@/core/retirement";
import { today } from "@/core/dates";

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

/** HSA coverage and what's in it per open tax year. Fields: `coverage` (self|family), `contributed_<year>`. */
export async function saveHsaSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const coverage = String(fd.get("coverage"));
    if (coverage !== "self" && coverage !== "family") throw new FieldError("Coverage: pick just me or family.", "coverage");
    // Only the tax years open today (the server's date), whatever the form was loaded with.
    const contributed = { ...(await loadHsaSettings(db)).contributed };
    for (const { taxYear } of openIraTaxYears(today())) {
      const v = money(fd, `contributed_${taxYear}`);
      if (v != null) contributed[String(taxYear)] = v;
    }
    await saveHsaSettings(db, { coverage, contributed });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "HSA saved. Changed your mind? Use Undo in the sidebar." };
}
