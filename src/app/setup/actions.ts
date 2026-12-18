"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/server/profile-context";
import { COMMON_BILLS } from "@/core/bills";
import { saveSetupMode, setCommonBillSkipped, setStepSkipped } from "@/services/plan";
import { loadSetupProgress, SETUP_STEPS, type SetupStepId } from "@/services/setup-progress";
import { addRecurringMany, RecurringInput, setRecurringActive } from "@/services/setup";
import { failure } from "@/server/form-data";
import { recurringFromForm } from "@/server/setup-forms";
import { nextAfter } from "./wizard/flow";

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
  if (!skip) redirect(`/setup?step=${step}`);
  // On to the next step setup goes through (after quick setup's last one, the plan).
  redirect(nextAfter(step as SetupStepId, await loadSetupProgress(db)).href);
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

/** The welcome screen's choice: quick setup (just what the plan needs) or full setup. Field: `mode`. */
export async function startSetupAction(fd: FormData) {
  const { db } = await requireProfile();
  await saveSetupMode(db, fd.get("mode") === "quick" ? "quick" : "full");
  revalidatePath("/", "layout");
  redirect(`/setup?step=${SETUP_STEPS[0].id}`);
}

export type BillsState = { error?: string; ok?: string; fields?: string[] } | undefined;

/**
 * Quick setup's bills, all on one screen, added in one change (one Undo). A row counts once anything
 * in it is typed: a suggested bill's amount or day, another bill's name, amount or date. A row without
 * an amount is added with the amount left for later (listed under Still to add). Rows are numbered
 * fields: `name_<n>`, `amount_<n>`, `frequency_<n>`, `day_<n>` or `nextChargeOn_<n>`, and for suggested
 * bills `suggested_<n>`, `kind_<n>` and `category_<n>`; `rows` is how many. `none=1` ("I have no
 * regular bills") marks the step as not applying. Then on to the plan.
 */
export async function saveQuickBillsAction(_: BillsState, fd: FormData): Promise<BillsState> {
  const { db } = await requireProfile();
  const count = Math.min(Number(fd.get("rows")) || 0, 50);
  const bills: RecurringInput[] = [];
  if (fd.get("none") === "1") {
    await setStepSkipped(db, "recurring", true);
    revalidatePath("/", "layout");
    redirect("/");
  }
  for (let n = 0; n < count; n++) {
    const get = (k: string) => String(fd.get(`${k}_${n}`) ?? "").trim();
    const suggested = get("suggested") === "1";
    const typed = suggested ? get("amount") || get("day") || get("nextChargeOn") : get("name") || get("amount") || get("nextChargeOn");
    if (!typed) continue; // doesn't apply, or not now: a suggested bill is still suggested on the Bills step
    const name = get("name");
    if (!name) return { error: "Give this bill a name, or clear its row.", fields: [`name_${n}`] };
    const row = new FormData();
    for (const k of ["name", "amount", "frequency", "day", "nextChargeOn", "kind", "category"]) if (get(k)) row.set(k, get(k));
    try {
      bills.push(RecurringInput.parse(recurringFromForm(row)));
    } catch (err) {
      // Say which bill, and outline its box (the form's names carry the row number).
      const f = failure(err);
      return { error: `${name}: ${f.error}`, fields: (f.fields ?? ["amount"]).map((x) => `${x === "amountCents" ? "amount" : x}_${n}`) };
    }
  }
  try {
    if (bills.length > 0) await addRecurringMany(db, bills);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  redirect("/");
}
