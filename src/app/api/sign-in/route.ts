/**
 * Sign in with the passcode: a plain form POST (works without JavaScript, and from the sign-in page
 * shown in place of any page). Public by design: it's how a session starts. Answers with a 303 to a
 * relative address, so it works behind Tailscale Serve whatever scheme and host the server sees.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  authFilePath,
  issueToken,
  lockoutSeconds,
  readAuthFile,
  REMEMBER_SECONDS,
  safeNextPath,
  SESSION_COOKIE,
  SHORT_SESSION_SECONDS,
  verifyPasscode,
} from "@/auth/core";
import { dataDir } from "@/db/env";

/** Wrong passcodes in a row (one user, so one counter for the whole server). */
const failures = ((globalThis as { __signInFailures?: { count: number; until: number } }).__signInFailures ??= { count: 0, until: 0 });

const seeOther = (location: string) => new NextResponse(null, { status: 303, headers: { Location: location } });

function back(next: string, params: Record<string, string>) {
  const q = new URLSearchParams(params);
  if (next !== "/") q.set("next", next);
  return seeOther(`/sign-in?${q}`);
}

export async function POST(request: NextRequest) {
  const fd = await request.formData();
  const next = safeNextPath(String(fd.get("next") ?? ""));
  const auth = readAuthFile(authFilePath(dataDir()));
  if (!auth) return seeOther("/sign-in");

  const now = Date.now();
  if (now < failures.until) return back(next, { error: "wait", seconds: String(Math.ceil((failures.until - now) / 1000)) });
  if (!verifyPasscode(String(fd.get("passcode") ?? ""), auth)) {
    failures.count++;
    failures.until = now + lockoutSeconds(failures.count) * 1000;
    return back(next, { error: "wrong" });
  }
  failures.count = 0;
  failures.until = 0;

  const remember = fd.get("remember") === "on";
  const res = seeOther(next);
  res.cookies.set(SESSION_COOKIE, issueToken(auth, remember ? REMEMBER_SECONDS : SHORT_SESSION_SECONDS), {
    httpOnly: true,
    sameSite: "lax",
    // Secure when the page is https (Tailscale Serve); plain http://127.0.0.1 keeps working.
    secure: (request.headers.get("origin") ?? "").startsWith("https://"),
    path: "/",
    ...(remember ? { maxAge: REMEMBER_SECONDS } : {}),
  });
  return res;
}
