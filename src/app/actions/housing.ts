"use server";

import { revalidatePath } from "next/cache";
import { failure } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { housingFromForm } from "@/server/setup-forms";
import { saveHousing } from "@/services/housing";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

export async function saveHousingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  try {
    await saveHousing(db, housingFromForm(fd));
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: "Housing saved. Changed your mind? Use Undo in the sidebar." };
}
