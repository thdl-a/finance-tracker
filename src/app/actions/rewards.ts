"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { failure, money as moneyField, pct as pctField, s as str0 } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { addCardPromotion, addRotatingQuarter, setQuarterActivated, updatePromotion } from "@/services/rewards";
import { approveQuarterDraft, dismissQuarterDraft, fetchQuarterDraft } from "@/services/rotating-drafts";

import type { DeleteResult } from "@/components/undo-toast";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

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
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Quarter saved. Remember to activate it with your issuer." };
}

/** Mark a card's rotating quarter activated (or not), with an Undo in the message. */
export async function setActivationAction(fd: FormData): Promise<DeleteResult> {
  const { db } = await requireProfile();
  const on = fd.get("activated") === "1";
  const label = String(fd.get("label") ?? "the bonus");
  try {
    const { batchId } = await setQuarterActivated(db, Number(fd.get("creditCardId")), String(fd.get("startsOn")), on);
    revalidatePath("/", "layout");
    return { batchId, message: on ? `Marked ${label} activated.` : `Marked ${label} not activated.` };
  } catch (err) {
    return { error: failure(err)?.error ?? "Couldn't save that. Please try again." };
  }
}

export async function promotionProgressAction(fd: FormData) {
  const { db } = await requireProfile();
  const patch: Parameters<typeof updatePromotion>[2] = { completed: fd.get("completed") === "on" };
  // This small inline form has nowhere to show an error, so an unreadable amount leaves that value unchanged.
  const safe = (k: string) => {
    try {
      return moneyField(fd, k);
    } catch {
      return undefined;
    }
  };
  if (fd.has("spent")) {
    const v = safe("spent");
    if (v !== undefined) patch.spendProgressCents = v;
  }
  if (fd.has("owed")) {
    const v = safe("owed");
    if (v !== undefined) {
      patch.balanceCents = v ?? 0;
      if (patch.balanceCents === 0) patch.completed = true;
    }
  }
  await updatePromotion(db, Number(fd.get("id")), patch);
  revalidatePath("/", "layout");
}

export async function addPromotionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const str = (k: string) => str0(fd, k) ?? undefined;
  const money = (k: string) => moneyField(fd, k) ?? undefined;
  const pct = (k: string) => pctField(fd, k) ?? undefined;
  try {
    await addCardPromotion(db, Number(fd.get("creditCardId")), {
      kind: String(fd.get("kind")) as "balance_transfer",
      endsOn: str("endsOn") ?? "",
      promoApr: pct("promoApr") ?? 0,
      balanceCents: money("balance"),
      feeCents: money("fee"),
      originalAmountCents: money("original"),
      purchasedOn: str("purchasedOn"),
      retroApr: pct("retroApr"),
      spendTargetCents: money("spendTarget"),
      bonusValueCents: money("bonusValue"),
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Special rate added." };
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
