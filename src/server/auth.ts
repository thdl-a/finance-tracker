/**
 * Session checks inside pages and Server Functions. The proxy (src/proxy.ts) is the first gate; these
 * make sure no action or page relies on it alone (src/server/server-actions-guard.test.ts enforces it).
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { io } from "next/cache";
import { authFilePath, readAuthFile, SESSION_COOKIE, verifyToken } from "@/auth/core";
import { dataDir } from "@/db/env";

/**
 * Is a passcode set? Without one the app is open in development and asks for one in production.
 * Call it only after something request-specific (cookies(), connection(), hasSession()).
 */
export function passcodeIsSet(): boolean {
  return readAuthFile(authFilePath(dataDir())) !== null;
}

export async function hasSession(): Promise<boolean> {
  // Read the request first: it makes this check run per request. Without it, a page could be
  // prerendered at build time with the build machine's answer ("no passcode") baked in.
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const auth = readAuthFile(authFilePath(dataDir()));
  if (!auth) return process.env.NODE_ENV !== "production";
  await io(); // the expiry check reads the clock, which Next only allows at request time
  return verifyToken(token, auth);
}

/** For pages and actions: sends anyone without a session to the sign-in page. */
export async function requireSession(): Promise<void> {
  if (!(await hasSession())) redirect("/sign-in");
}
