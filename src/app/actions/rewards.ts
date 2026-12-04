"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { addRotatingQuarter, setQuarterActivated, updatePromotion } from "@/services/rewards";

export type ActionState = { error?: string; ok?: string } | undefined;

export async function addQuarterAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await addRotatingQuarter(db, {
      cardProductId: Number(fd.get("cardProductId")),
      year: Number(fd.get("year")),
      quarter: Number(fd.get("quarter")),
      categories: fd.getAll("categories").map(String) as never,
    });
  } catch (err) {
    if (err instanceof ZodError) return { error: "Pick between 1 and 6 categories." };
    return { error: err instanceof Error ? err.message : "Could not save." };
  }
  revalidatePath("/", "layout");
  return { ok: "Quarter saved. Remember to activate it with your issuer." };
}

export async function toggleActivationAction(fd: FormData) {
  const { db } = await requireProfile();
  await setQuarterActivated(db, Number(fd.get("creditCardId")), String(fd.get("startsOn")), fd.get("activated") === "1");
  revalidatePath("/", "layout");
}

export async function promotionProgressAction(fd: FormData) {
  const { db } = await requireProfile();
  const raw = String(fd.get("spent") ?? "").trim();
  await updatePromotion(db, Number(fd.get("id")), {
    spendProgressCents: raw ? toCents(raw) : null,
    completed: fd.get("completed") === "on",
  });
  revalidatePath("/", "layout");
}
