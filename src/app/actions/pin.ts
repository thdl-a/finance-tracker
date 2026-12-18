"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { issueUnlock, pinProblem, UNLOCK_COOKIE, UNLOCK_COOKIE_OPTIONS } from "@/auth/pin";
import { safeNextPath } from "@/auth/core";
import { checkProfilePin, getProfile, setProfilePin } from "@/profiles";
import { getActiveProfile, isUnlocked } from "@/server/profile-context";
import { requireSession } from "@/server/auth";

export type PinState = { error?: string; ok?: string; fields?: string[] } | undefined;

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const waitText = (s: number) => (s >= 90 ? `${Math.ceil(s / 60)} minutes` : `${s} seconds`);

async function unlockFor(id: string) {
  const p = getProfile(id);
  (await cookies()).set(UNLOCK_COOKIE, issueUnlock(id, p.pin!), UNLOCK_COOKIE_OPTIONS);
}

/** The profile shown on the PIN page, if it's still the active one (another tab may have switched). */
async function shownProfile(fd: FormData) {
  const profile = await getActiveProfile();
  if (!profile) redirect("/profiles?welcome=1");
  return profile.id === str(fd, "profileId") ? profile : null;
}
const SWITCHED: PinState = { error: "The profile was switched in another window. Reload this page." };

/** Open the active profile with its PIN. */
export async function unlockAction(_: PinState, fd: FormData): Promise<PinState> {
  await requireSession();
  const profile = await shownProfile(fd);
  if (!profile) return SWITCHED;
  if (!profile.pin) return { error: "This profile's PIN was reset. Reload this page to choose a new one." };
  const check = checkProfilePin(profile.id, str(fd, "pin"));
  if (!check.ok) {
    return { error: check.waitSeconds > 0 ? `That's not it. Too many wrong tries: wait ${waitText(check.waitSeconds)}, then try again.` : "That PIN isn't right.", fields: ["pin"] };
  }
  await unlockFor(profile.id);
  redirect(safeNextPath(str(fd, "next")));
}

/** Choose the active profile's first PIN (a profile with none can't be opened until it has one). */
export async function choosePinAction(_: PinState, fd: FormData): Promise<PinState> {
  await requireSession();
  const profile = await shownProfile(fd);
  if (!profile) return SWITCHED;
  if (profile.pin) return { error: "This profile has a PIN already. Enter it to open the profile." };
  const pin = str(fd, "pin");
  const problem = pinProblem(pin);
  if (problem) return { error: problem, fields: ["pin"] };
  if (pin !== str(fd, "confirm")) return { error: "The two PINs don't match.", fields: ["confirm"] };
  setProfilePin(profile.id, pin);
  await unlockFor(profile.id);
  redirect(safeNextPath(str(fd, "next")));
}

/** Change the open profile's PIN: the current one is needed, so nobody can change it at an unattended screen. */
export async function changePinAction(_: PinState, fd: FormData): Promise<PinState> {
  await requireSession();
  const profile = getProfile(str(fd, "id"));
  if (!(await isUnlocked(profile)) || !profile.pin) return { error: "Open this profile with its PIN first." };
  const check = checkProfilePin(profile.id, str(fd, "current"));
  if (!check.ok) return { error: check.waitSeconds > 0 ? `Wrong PIN. Wait ${waitText(check.waitSeconds)}, then try again.` : "The current PIN isn't right.", fields: ["current"] };
  const pin = str(fd, "pin");
  const problem = pinProblem(pin);
  if (problem) return { error: problem, fields: ["pin"] };
  if (pin !== str(fd, "confirm")) return { error: "The two new PINs don't match.", fields: ["confirm"] };
  setProfilePin(profile.id, pin);
  await unlockFor(profile.id);
  revalidatePath("/profiles");
  return { ok: "PIN changed. Other devices need the new one." };
}

/** Lock now (the Lock button); returns the PIN page, which the button loads in full. */
export async function lockAction(): Promise<string> {
  await requireSession();
  (await cookies()).delete(UNLOCK_COOKIE);
  return "/unlock";
}

/** Lock after 5 minutes without use: called by the page, which then shows the PIN screen. */
export async function lockIdleAction() {
  await requireSession();
  (await cookies()).delete(UNLOCK_COOKIE);
}
