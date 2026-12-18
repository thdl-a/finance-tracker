/**
 * First gate for every request (Next.js Proxy, Node.js runtime): host check, then passcode session.
 * Server code checks the session again (src/server/auth.ts), as the Next docs require for Server Functions.
 */
import { NextResponse, type NextRequest } from "next/server";
import { authFilePath, readAuthFile, SESSION_COOKIE } from "@/auth/core";
import { gate } from "@/auth/gate";
import { issueUnlock, readPinOf, UNLOCK_COOKIE, UNLOCK_COOKIE_OPTIONS, unlockProfileId, verifyUnlock } from "@/auth/pin";
import { dataDir } from "@/db/env";

export function proxy(request: NextRequest) {
  const url = request.nextUrl;
  const result = gate({
    host: request.headers.get("host"),
    allowedHosts: process.env.ALLOWED_HOSTS,
    method: request.method,
    isServerAction: request.headers.has("next-action"),
    path: url.pathname + url.search,
    token: request.cookies.get(SESSION_COOKIE)?.value,
    auth: readAuthFile(authFilePath(dataDir())),
    production: process.env.NODE_ENV === "production",
  });

  switch (result.kind) {
    case "allow":
      return withUnlock(request, pagePath(url));
    case "bad-host":
      return new NextResponse("This address isn't allowed. Open the app at its usual address.", { status: 421 });
    case "unauthorized":
      return new NextResponse("Sign in first.", { status: 401 });
    case "sign-in": {
      // Show the sign-in page in place (the address stays what was asked for; signing in reloads it).
      // An internal rewrite, not a redirect: behind Tailscale Serve the server can't be sure of the
      // public scheme and host, and a redirect needs both.
      const to = request.nextUrl.clone(); // same internal origin, so the rewrite never leaves the server
      to.pathname = "/sign-in";
      to.protocol = "http:"; // behind Tailscale Serve this says https, but the server itself only speaks http
      to.search = result.next === "/" ? "" : `?next=${encodeURIComponent(result.next)}`;
      return NextResponse.rewrite(to);
    }
  }
}

/** The page's address without Next's internal `_rsc` value (a client navigation adds it). */
function pagePath(url: NextRequest["nextUrl"]) {
  const params = new URLSearchParams(url.search);
  params.delete("_rsc");
  const q = params.toString();
  return url.pathname + (q ? `?${q}` : "");
}

/**
 * Passes the page asked for on to the server (so unlocking a profile can come back to it), and keeps
 * an unlocked profile open for another 5 minutes from this request: it locks only when left alone.
 */
function withUnlock(request: NextRequest, path: string) {
  const forward = new Headers(request.headers);
  forward.set("x-fin-path", path);
  const res = NextResponse.next({ request: { headers: forward } });
  const token = request.cookies.get(UNLOCK_COOKIE)?.value;
  const id = unlockProfileId(token);
  const pin = id ? readPinOf(dataDir(), id) : undefined;
  if (id && pin && verifyUnlock(token, id, pin)) {
    res.cookies.set(UNLOCK_COOKIE, issueUnlock(id, pin), UNLOCK_COOKIE_OPTIONS);
  }
  return res;
}

export const config = {
  // Everything except static build files and the health check (the sign-in page still gets the host check).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health).*)"],
};
