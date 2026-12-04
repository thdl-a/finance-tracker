"use server";

import { revalidatePath } from "next/cache";
import { latestUndoable, revertBatch, type RevertConflict } from "@/db/history";
import { createRestorePoint, deleteRestorePoint, restoreFromPoint } from "@/profiles";
import { requireProfile } from "@/server/profile-context";

export type RevertState = { ok?: string; error?: string; conflicts?: RevertConflict[]; batchId?: number } | undefined;

export async function revertAction(_: RevertState, fd: FormData): Promise<RevertState> {
  const { db } = await requireProfile();
  const batchId = Number(fd.get("batchId"));
  const force = fd.get("force") === "1";
  const res = await revertBatch(db, batchId, { force });
  revalidatePath("/", "layout");
  if (res.ok) return { ok: "Done." };
  if (res.alreadyReverted) return { error: "That change was already undone." };
  return { conflicts: res.conflicts, batchId };
}

export async function undoLatestAction() {
  const { db } = await requireProfile();
  const latest = await latestUndoable(db);
  if (latest) await revertBatch(db, latest.id);
  revalidatePath("/", "layout");
}

export async function createRestorePointAction(fd: FormData) {
  const { profile } = await requireProfile();
  await createRestorePoint(profile.id, String(fd.get("label") || "Manual restore point"));
  revalidatePath("/history");
}

export async function restoreRestorePointAction(fd: FormData) {
  const { profile } = await requireProfile();
  await restoreFromPoint(profile.id, String(fd.get("id")));
  revalidatePath("/", "layout");
}

export async function deleteRestorePointAction(fd: FormData) {
  const { profile } = await requireProfile();
  deleteRestorePoint(profile.id, String(fd.get("id")));
  revalidatePath("/history");
}
