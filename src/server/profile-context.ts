/** Resolve the active profile for a request (cookie, else last used), check it's unlocked, and open its database. */
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { findProfile, lastUsedProfileId, needsPin, openProfileDb, type Profile } from "@/profiles";
import { UNLOCK_COOKIE, verifyUnlock } from "@/auth/pin";
import { safeNextPath } from "@/auth/core";
import type { DB } from "@/db/client";
import { requireSession } from "@/server/auth";

export const PROFILE_COOKIE = "profile_id";
/** Set by the proxy: the page asked for, so unlocking can go back to it. */
export const PATH_HEADER = "x-fin-path";

export async function getActiveProfile(): Promise<Profile | null> {
  const id = (await cookies()).get(PROFILE_COOKIE)?.value;
  return findProfile(id) ?? findProfile(lastUsedProfileId()) ?? null;
}

/** Can this browser see the profile now? The demo, or a PIN entered in the last 5 minutes of use. */
export async function isUnlocked(profile: Profile): Promise<boolean> {
  if (!needsPin(profile)) return true;
  if (!profile.pin) return false; // no PIN chosen yet: choosing one comes first
  await io(); // the expiry check reads the clock
  return verifyUnlock((await cookies()).get(UNLOCK_COOKIE)?.value, profile.id, profile.pin);
}

/** The unlock page, coming back to `next` (the page asked for, by default). */
export async function unlockHref(next?: string): Promise<string> {
  const path = safeNextPath(next ?? (await headers()).get(PATH_HEADER));
  return path === "/" ? "/unlock" : `/unlock?next=${encodeURIComponent(path)}`;
}

/** For pages that need data: sends first-time users to create a profile, and a locked profile to its PIN. */
export async function requireProfile(): Promise<{ profile: Profile; db: DB }> {
  await requireSession();
  const profile = await getActiveProfile();
  if (!profile) redirect("/profiles?welcome=1");
  if (!(await isUnlocked(profile))) redirect(await unlockHref());
  // Personal data is always read at request time (dates like "today" included).
  await io();
  const { db } = await openProfileDb(profile.id);
  return { profile, db };
}
