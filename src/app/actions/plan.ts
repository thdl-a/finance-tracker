"use server";

import { revalidatePath } from "next/cache";
import { deleted, failure, FieldError, int, money, pct, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { removeIncomeChange, removePaycheckAdjustment, savePlanSettings, setIncomeChange, setPaycheckAdjustment, setPromoSetAside } from "@/services/plan";
import type { ActionState } from "./setup";

/** Plan settings: expected return (%), savings rate (%), cushion and emergency-fund months, optional own spending figure. */
export async function savePlanSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const months = (k: string) => {
      const v = s(fd, k);
      const n = v === null ? NaN : Number(v);
      if (!Number.isFinite(n)) throw new FieldError(k === "cushionMonths" ? "Months to keep in checking: enter a number, like 1." : "Emergency fund months: enter a number, like 3.", k);
      return n;
    };
    const savingsRate = () => {
      const v = pct(fd, "savingsRate");
      if (v == null) return null;
      const growth = pct(fd, "expectedReturn");
      if (growth != null && v > growth) throw new FieldError("Savings interest: enter no more than your expected investment growth.", "savingsRate");
      return v;
    };
    await savePlanSettings(db, {
      expectedReturn: required(pct(fd, "expectedReturn"), "expectedReturn"),
      cushionMonths: months("cushionMonths"),
      emergencyMonths: months("emergencyMonths"),
      savingsRate: savingsRate(),
      retirementPct: required(pct(fd, "retirementPct"), "retirementPct"),
      spendingMonthlyCents: money(fd, "spendingMonthly"),
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Plan settings saved. Changed your mind? Use Undo in the sidebar." };
}

/** Money set aside so far for a 0% payoff. Fields: `promoId`, `setAside`. */
export async function setPromoSetAsideAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await setPromoSetAside(db, required(int(fd, "promoId"), "promoId"), money(fd, "setAside") ?? 0);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Set-aside saved. Changed your mind? Use Undo in the sidebar." };
}

/** One-time take-home amount for one payday. Fields: `incomeSourceId`, `payDate` (scheduled), `amount`, `note`. */
export async function setPaycheckAdjustmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const payDate = s(fd, "payDate");
    if (!payDate) throw new FieldError("Pick which payday this is for.", "payDate");
    await setPaycheckAdjustment(db, {
      incomeSourceId: required(int(fd, "incomeSourceId"), "incomeSourceId"),
      payDate,
      netCents: required(money(fd, "amount"), "amount"),
      note: s(fd, "note"),
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Paycheck amount saved. Changed your mind? Use Undo in the sidebar." };
}

export async function removePaycheckAdjustmentAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Back to the usual amount for that payday.", () => removePaycheckAdjustment(db, Number(fd.get("id"))));
  revalidatePath("/", "layout");
  return res;
}

/** A raise or other lasting pay change. Fields: `incomeSourceId`, `effectiveOn`, `net`, `gross`, `note`. */
export async function setIncomeChangeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const effectiveOn = s(fd, "effectiveOn");
    if (!effectiveOn) throw new FieldError("Pick the date of the first paycheck with the new amount.", "effectiveOn");
    await setIncomeChange(db, {
      incomeSourceId: required(int(fd, "incomeSourceId"), "incomeSourceId"),
      effectiveOn,
      netPerPaycheckCents: required(money(fd, "net"), "net"),
      grossAnnualCents: money(fd, "gross"),
      note: s(fd, "note"),
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Pay change saved. Your plan uses the new amount from that paycheck on." };
}

export async function removeIncomeChangeAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Pay change removed.", () => removeIncomeChange(db, Number(fd.get("id"))));
  revalidatePath("/", "layout");
  return res;
}
