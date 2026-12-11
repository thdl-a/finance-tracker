"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { revertBatch, undoRedoTargets, type RevertConflict } from "@/db/history";
import { createRestorePoint, deleteRestorePoint, restoreFromPoint } from "@/profiles";
import { requireProfile } from "@/server/profile-context";
import { requireSession } from "@/server/auth";

export type RevertState = { ok?: string; error?: string; conflicts?: RevertConflict[]; batchId?: number } | undefined;

export async function revertAction(_: RevertState, fd: FormData): Promise<RevertState> {
  const { db } = await requireProfile();
  const batchId = Number(fd.get("batchId"));
  const force = fd.get("force") === "1";
  const res = await revertBatch(db, batchId, { force });
  revalidatePath("/", "layout");
  if (res.ok) return { ok: "Done — that change has been reversed." };
  if (res.alreadyReverted) return { error: "That change was already reversed." };
  return { conflicts: res.conflicts, batchId };
}

async function undoOrRedo(which: "undo" | "redo") {
  const { db } = await requireProfile();
  const target = (await undoRedoTargets(db))[which];
  const res = target ? await revertBatch(db, target.id) : null;
  revalidatePath("/", "layout");
  // Blocked by later edits: show which change it was on History, where it can be forced or left alone.
  if (res && !res.ok && !res.alreadyReverted) redirect(`/history?blocked=${target!.id}`);
}

export async function undoLatestAction() {
  await requireSession();
  await undoOrRedo("undo");
}

export async function redoLatestAction() {
  await requireSession();
  await undoOrRedo("redo");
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
