"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import {
  createProfile,
  deleteProfile,
  duplicateProfile,
  PROFILE_COLORS,
  ProfileError,
  purgeDeletedProfile,
  restoreDeletedProfile,
  setLastUsedProfile,
  updateProfile,
  type Profile,
} from "@/profiles";
import { PROFILE_COOKIE } from "@/server/profile-context";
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

async function activate(id: string) {
  (await cookies()).set(PROFILE_COOKIE, id, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  setLastUsedProfile(id);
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
  // A brand-new profile has nothing to show yet: go straight to setup.
  redirect("/setup");
}

export async function updateProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
    const p = updateProfile(str(fd, "id"), { name: str(fd, "name"), color: color(fd), birthYear: birthYear(fd) });
    revalidatePath("/", "layout");
    return { ok: `Saved "${p.name}".` };
  } catch (err) {
    return fail(err);
  }
}

export async function switchProfileAction(fd: FormData) {
  await requireSession();
  await activate(str(fd, "id"));
  revalidatePath("/", "layout");
}

export async function duplicateProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  try {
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
    const { profile } = await deleteProfile(str(fd, "id"));
    const jar = await cookies();
    if (jar.get(PROFILE_COOKIE)?.value === profile.id) jar.delete(PROFILE_COOKIE);
    revalidatePath("/", "layout");
    return { ok: `Moved "${profile.name}" to trash. You can restore it below.` };
  } catch (err) {
    return fail(err);
  }
}

export async function restoreProfileAction(fd: FormData) {
  await requireSession();
  restoreDeletedProfile(str(fd, "trashId"));
  revalidatePath("/", "layout");
}

export async function purgeProfileAction(fd: FormData) {
  await requireSession();
  purgeDeletedProfile(str(fd, "trashId"));
  revalidatePath("/", "layout");
}
