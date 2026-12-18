"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import {
  createProfile,
  deleteProfile,
  duplicateProfile,
  checkTrashPin,
  getProfile,
  listDeletedProfiles,
  PROFILE_COLORS,
  ProfileError,
  purgeDeletedProfile,
  restoreDeletedProfile,
  setLastUsedProfile,
  updateProfile,
  type Profile,
} from "@/profiles";
import { UNLOCK_COOKIE } from "@/auth/pin";
import { isUnlocked, PROFILE_COOKIE } from "@/server/profile-context";
import { requireSession } from "@/server/auth";

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const color = (fd: FormData) => {
  const c = str(fd, "color");
  return (PROFILE_COLORS as readonly string[]).includes(c) ? (c as Profile["color"]) : undefined;
};

const birthYear = (fd: FormData) => {
  const raw = String(fd.get("birthYear") ?? "").trim();
  return raw === "" ? null : Number(raw);
};

/** Make a profile the active one. Switching locks the one you were in: coming back needs its PIN. */
async function activate(id: string) {
  const jar = await cookies();
  if (jar.get(PROFILE_COOKIE)?.value !== id) jar.delete(UNLOCK_COOKIE);
  jar.set(PROFILE_COOKIE, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  setLastUsedProfile(id);
}

/** Changing a profile (rename, copy, delete) needs it open with its PIN, so nobody can change someone else's. */
async function assertOpen(id: string) {
  if (!(await isUnlocked(getProfile(id)))) throw new ProfileError("Open this profile with its PIN first.", "locked");
}

function fail(err: unknown): ActionState {
  unstable_rethrow(err);
  if (err instanceof ProfileError) return { error: err.message };
  console.error(err);
  return { error: "Something went wrong. Please try again." };
}

export async function createProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  let profile: Profile;
  try {
    const by = birthYear(fd);
    if (by == null) return { error: "Please enter your birth year. It's used for retirement limits (people 50 and over can save extra)." };
    profile = await createProfile({ name: str(fd, "name"), color: color(fd), birthYear: by });
    await activate(profile.id);
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/", "layout");
  // A brand-new profile has nothing to show yet: choose its PIN, then straight to setup.
  redirect("/unlock?next=%2Fsetup");
}

export async function updateProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    await assertOpen(str(fd, "id"));
    const p = updateProfile(str(fd, "id"), { name: str(fd, "name"), color: color(fd), birthYear: birthYear(fd) });
    revalidatePath("/", "layout");
    return { ok: `Saved "${p.name}".` };
  } catch (err) {
    return fail(err);
  }
}

/** Switch profile; returns where to go next (its PIN first, unless it's the demo). The page loads it in full. */
export async function switchProfileAction(fd: FormData): Promise<string> {
  await requireSession();
  const id = str(fd, "id");
  await activate(id);
  revalidatePath("/", "layout");
  return (await isUnlocked(getProfile(id))) ? "/" : "/unlock";
}

export async function duplicateProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    await assertOpen(str(fd, "id"));
    const p = await duplicateProfile(str(fd, "id"), str(fd, "name"));
    revalidatePath("/", "layout");
    return { ok: `Created "${p.name}".` };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    if (str(fd, "confirm") !== str(fd, "name")) return { error: "Type the profile name exactly to confirm." };
    await assertOpen(str(fd, "id"));
    const { profile } = await deleteProfile(str(fd, "id"));
    const jar = await cookies();
    if (jar.get(PROFILE_COOKIE)?.value === profile.id) jar.delete(PROFILE_COOKIE);
    revalidatePath("/", "layout");
    return { ok: `Moved "${profile.name}" to trash. You can restore it below.` };
  } catch (err) {
    return fail(err);
  }
}

/** A deleted profile with a PIN needs it to be brought back or erased, so nobody can do either to someone else's. */
function trashPinProblem(trashId: string, pin: string): string | null {
  if (!listDeletedProfiles().some((d) => d.trashId === trashId)) return "That deleted profile isn't there anymore.";
  const check = checkTrashPin(trashId, pin);
  if (check.ok) return null;
  return check.waitSeconds > 0 ? `That's not it. Too many wrong tries: wait ${check.waitSeconds} seconds, then try again.` : "That PIN isn't right.";
}

export async function restoreProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    const problem = trashPinProblem(str(fd, "trashId"), str(fd, "pin"));
    if (problem) return { error: problem, fields: ["pin"] };
    const p = restoreDeletedProfile(str(fd, "trashId"));
    revalidatePath("/", "layout");
    return { ok: `Brought back "${p.name}".` };
  } catch (err) {
    return fail(err);
  }
}

export async function purgeProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    const entry = listDeletedProfiles().find((d) => d.trashId === str(fd, "trashId"));
    if (entry && str(fd, "confirm") !== entry.profile.name) return { error: `Type "${entry.profile.name}" to confirm.`, fields: ["confirm"] };
    const problem = trashPinProblem(str(fd, "trashId"), str(fd, "pin"));
    if (problem) return { error: problem, fields: ["pin"] };
    purgeDeletedProfile(str(fd, "trashId"));
    revalidatePath("/", "layout");
    return { ok: `Erased "${entry?.profile.name}" for good.` };
  } catch (err) {
    return fail(err);
  }
}
