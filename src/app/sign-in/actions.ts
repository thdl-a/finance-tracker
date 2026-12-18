"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE } from "@/auth/core";
import { UNLOCK_COOKIE } from "@/auth/pin";

// Signing in is a plain form POST to /api/sign-in (it must work from the sign-in page shown in place
// of any page, where a Server Action would post to that page's address).

// Public by design: signing out needs no session (allow-listed in server-actions-guard.test.ts).
export async function signOutAction() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(UNLOCK_COOKIE); // signing out locks the profile too
  redirect("/sign-in");
}
