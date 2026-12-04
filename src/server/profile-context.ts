/** Resolve the active profile for a request (cookie, else last used) and open its database. */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { findProfile, lastUsedProfileId, openProfileDb, type Profile } from "@/profiles";
import type { DB } from "@/db/client";

export const PROFILE_COOKIE = "profile_id";

export async function getActiveProfile(): Promise<Profile | null> {
  const id = (await cookies()).get(PROFILE_COOKIE)?.value;
  return findProfile(id) ?? findProfile(lastUsedProfileId()) ?? null;
}

/** For pages that need data: sends first-time users to create a profile. */
export async function requireProfile(): Promise<{ profile: Profile; db: DB }> {
  const profile = await getActiveProfile();
  if (!profile) redirect("/profiles?welcome=1");
  const { db } = await openProfileDb(profile.id);
  return { profile, db };
}
