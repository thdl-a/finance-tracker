"use server";

import { revalidatePath } from "next/cache";
import { friendlyError, int, money, pct, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { removePaycheckAdjustment, savePlanSettings, setPaycheckAdjustment, setPromoSetAside } from "@/services/plan";
import type { ActionState } from "./setup";

/** Plan settings: expected return (%), cushion and emergency-fund months, optional own spending figure. */
export async function savePlanSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const months = (k: string) => {
      const v = s(fd, k);
      const n = v === null ? NaN : Number(v);
      if (!Number.isFinite(n)) throw new Error(k === "cushionMonths" ? "Months to keep in checking: enter a number, like 1.5." : "Emergency fund months: enter a number, like 3.");
      return n;
    };
    await savePlanSettings(db, {
      expectedReturn: required(pct(fd, "expectedReturn"), "expectedReturn"),
      cushionMonths: months("cushionMonths"),
      emergencyMonths: months("emergencyMonths"),
      spendingMonthlyCents: money(fd, "spendingMonthly"),
    });
  } catch (err) {
    return { error: friendlyError(err) };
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
    return { error: friendlyError(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Set-aside saved. Changed your mind? Use Undo in the sidebar." };
}

/** One-time take-home amount for one payday. Fields: `incomeSourceId`, `payDate` (scheduled), `amount`, `note`. */
export async function setPaycheckAdjustmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const payDate = s(fd, "payDate");
    if (!payDate) throw new Error("Pick which payday this is for.");
    await setPaycheckAdjustment(db, {
      incomeSourceId: required(int(fd, "incomeSourceId"), "incomeSourceId"),
      payDate,
      netCents: required(money(fd, "amount"), "amount"),
      note: s(fd, "note"),
    });
  } catch (err) {
    return { error: friendlyError(err) };
  }
  revalidatePath("/", "layout");
  return { ok: "Paycheck amount saved. Changed your mind? Use Undo in the sidebar." };
}

export async function removePaycheckAdjustmentAction(fd: FormData) {
  const { db } = await requireProfile();
  await removePaycheckAdjustment(db, Number(fd.get("id")));
  revalidatePath("/", "layout");
}
