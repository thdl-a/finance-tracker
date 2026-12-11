/** Resolve the active profile for a request (cookie, else last used) and open its database. */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { findProfile, lastUsedProfileId, openProfileDb, type Profile } from "@/profiles";
import type { DB } from "@/db/client";
import { requireSession } from "@/server/auth";

export const PROFILE_COOKIE = "profile_id";

export async function getActiveProfile(): Promise<Profile | null> {
  const id = (await cookies()).get(PROFILE_COOKIE)?.value;
  return findProfile(id) ?? findProfile(lastUsedProfileId()) ?? null;
}

/** For pages that need data: sends first-time users to create a profile. */
export async function requireProfile(): Promise<{ profile: Profile; db: DB }> {
  await requireSession();
  const profile = await getActiveProfile();
  if (!profile) redirect("/profiles?welcome=1");
  // Personal data is always read at request time (dates like "today" included).
  await io();
  const { db } = await openProfileDb(profile.id);
  return { profile, db };
}
