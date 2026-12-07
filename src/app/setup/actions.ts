"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/server/profile-context";
import { COMMON_BILLS } from "@/core/bills";
import { setCommonBillSkipped, setStepSkipped } from "@/services/plan";
import { SETUP_STEPS } from "@/services/setup-progress";
import { setRecurringActive } from "@/services/setup";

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

/** A suggested common bill: "Doesn't apply" (skip = "1") hides it; Undo (skip = "0") suggests it again. Fields: `key`, `skip`. */
export async function skipCommonBillAction(fd: FormData) {
  const bill = COMMON_BILLS.find((b) => b.key === fd.get("key"));
  if (!bill) return;
  const { db } = await requireProfile();
  await setCommonBillSkipped(db, bill.key, bill.name, fd.get("skip") !== "0");
  revalidatePath("/", "layout");
}

/** Pause a bill (pause = "1") or start it again (pause = "0"). Fields: `id`, `pause`. */
export async function pauseBillAction(fd: FormData) {
  const id = Number(fd.get("id"));
  if (!Number.isInteger(id)) return;
  const { db } = await requireProfile();
  await setRecurringActive(db, id, fd.get("pause") === "0");
  revalidatePath("/", "layout");
}
