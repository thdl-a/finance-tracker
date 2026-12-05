"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/server/profile-context";
import { setStepSkipped } from "@/services/plan";
import { SETUP_STEPS } from "@/services/setup-progress";

/**
 * "Skip, doesn't apply" (skip = "1") or Undo (skip = "0") for a setup step. Skipping moves on to the
 * next step; undoing stays where you are. Form fields: `step`, `skip`.
 */
export async function skipStepAction(fd: FormData) {
  const step = String(fd.get("step"));
  const skip = fd.get("skip") !== "0";
  const idx = SETUP_STEPS.findIndex((s) => s.id === step);
  if (idx < 0 || step === "review") return;
  const { db } = await requireProfile();
  await setStepSkipped(db, step, skip);
  revalidatePath("/", "layout");
  redirect(`/setup?step=${skip ? SETUP_STEPS[idx + 1].id : step}`);
}
