"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
import { requireProfile } from "@/server/profile-context";
import { addRotatingQuarter, setQuarterActivated, updatePromotion } from "@/services/rewards";
import { approveQuarterDraft, dismissQuarterDraft, fetchQuarterDraft } from "@/services/rotating-drafts";

export type ActionState = { error?: string; ok?: string } | undefined;

export async function addQuarterAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await addRotatingQuarter(db, {
      cardProductId: Number(fd.get("cardProductId")),
      year: Number(fd.get("year")),
      quarter: Number(fd.get("quarter")),
      categories: fd.getAll("categories").map(String),
      activateBy: String(fd.get("activateBy") ?? "") || undefined,
    });
  } catch (err) {
    if (err instanceof ZodError) return { error: "Pick between 1 and 8 categories." };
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

// ---------------------------------------------------------------- rotating-quarter AI drafts

export async function fetchQuarterDraftAction(productId: number, year: number, quarter: number, force = false) {
  const { db } = await requireProfile();
  const rec = await fetchQuarterDraft(db, productId, year, quarter, { force });
  revalidatePath("/cards");
  return rec.status;
}

export async function approveQuarterDraftAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await approveQuarterDraft(
      db,
      Number(fd.get("productId")),
      Number(fd.get("year")),
      Number(fd.get("quarter")),
      fd.getAll("categories").map(String),
    );
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Could not save." };
  }
  revalidatePath("/", "layout");
  return { ok: "Categories saved." };
}

export async function dismissQuarterDraftAction(fd: FormData) {
  const { db } = await requireProfile();
  await dismissQuarterDraft(db, Number(fd.get("productId")), Number(fd.get("year")), Number(fd.get("quarter")));
  revalidatePath("/cards");
}
