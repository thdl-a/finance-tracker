/** What the proxy does with a request. Pure, so every case is unit-tested (src/auth/gate.test.ts). */
import { verifyToken, type AuthFile } from "./core";

export type GateInput = {
  /** The Host header as received. */
  host: string | null;
  /** ALLOWED_HOSTS, comma-separated; empty means any host (development on 127.0.0.1). */
  allowedHosts: string | undefined;
  method: string;
  /** Server Action calls carry a `next-action` header. */
  isServerAction: boolean;
  /** Path plus query string, e.g. "/bills?tab=paused". */
  path: string;
  token: string | undefined;
  /** null when no passcode has been set. */
  auth: AuthFile | null;
  production: boolean;
  nowMs?: number;
};

export type GateResult =
  | { kind: "allow" }
  | { kind: "bad-host" }
  | { kind: "unauthorized" }
  | { kind: "sign-in"; next: string };

export function parseAllowedHosts(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * localhost / 127.0.0.1 / [::1], any port. Always allowed: DNS rebinding needs a host name the attacker
 * controls, and Next's own internal rewrites (e.g. to the sign-in page) arrive as localhost.
 */
export function isLoopbackHost(host: string): boolean {
  const name = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
  return name === "localhost" || name === "127.0.0.1" || name === "[::1]";
}

export function gate(input: GateInput): GateResult {
  const allowed = parseAllowedHosts(input.allowedHosts);
  const host = (input.host ?? "").toLowerCase();
  // Blocks DNS rebinding: a web page can't reach 127.0.0.1:3000 under its own hostname.
  if (allowed.length > 0 && !allowed.includes(host) && !isLoopbackHost(host)) return { kind: "bad-host" };

  // The sign-in page (and its sign-in action) is reachable without a session, but only on an allowed host.
  if (isSignInPath(input.path)) return { kind: "allow" };

  // No passcode yet: open in development; in production every page explains how to set one.
  if (!input.auth) return input.production ? deny(input) : { kind: "allow" };
  if (verifyToken(input.token, input.auth, input.nowMs)) return { kind: "allow" };
  return deny(input);
}

/** The sign-in page and the form it posts to (/api/sign-in): reachable without a session. */
export function isSignInPath(path: string): boolean {
  const pathname = path.split("?")[0];
  return pathname === "/sign-in" || pathname.startsWith("/sign-in/") || pathname === "/api/sign-in";
}

function deny(input: GateInput): GateResult {
  // A redirected POST would be replayed against /sign-in: answer actions and other writes with 401.
  if (input.isServerAction || (input.method !== "GET" && input.method !== "HEAD")) return { kind: "unauthorized" };
  return { kind: "sign-in", next: input.path };
}
