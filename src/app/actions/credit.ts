"use server";

import { revalidatePath } from "next/cache";
import { deleted, failure, FieldError, int, money, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { addCreditScore, deleteCreditScore, setRewardsBalance } from "@/services/credit";
import type { ActionState } from "./setup";

/** Fields: `checkedOn`, `score`, `bureau`, `model`, `source`. */
export async function addCreditScoreAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const checkedOn = s(fd, "checkedOn");
    if (!checkedOn) throw new FieldError("Pick the date you checked your score.", "checkedOn");
    const score = required(int(fd, "score"), "score");
    if (score < 300 || score > 850) throw new FieldError("Score: credit scores run from 300 to 850.", "score");
    await addCreditScore(db, {
      checkedOn,
      score,
      bureau: (s(fd, "bureau") ?? null) as "equifax" | null,
      model: (s(fd, "model") ?? null) as "fico" | null,
      source: s(fd, "source"),
    });
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Score saved." };
}

export async function deleteCreditScoreAction(fd: FormData) {
  const { db } = await requireProfile();
  const res = await deleted("Score removed.", () => deleteCreditScore(db, Number(fd.get("id"))));
  revalidatePath("/", "layout");
  return res;
}

/**
 * Fields: `cardId`, and `rewardsBalance` (points/miles) or `rewardsCash` (dollars, for cash back).
 * Blank clears the balance.
 */
export async function setRewardsBalanceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    const points = fd.has("rewardsCash") ? money(fd, "rewardsCash") : int(fd, "rewardsBalance");
    if (points != null && points < 0) throw new FieldError("Rewards balance can't be negative.", fd.has("rewardsCash") ? "rewardsCash" : "rewardsBalance");
    await setRewardsBalance(db, required(int(fd, "cardId"), "cardId"), points);
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Rewards balance saved." };
}
