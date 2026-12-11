import { describe, expect, it } from "vitest";
import { createAuthFile, issueToken } from "./core";
import { gate, type GateInput } from "./gate";

const auth = createAuthFile("correct horse", null);
const good = issueToken(auth, 3600);

const req = (over: Partial<GateInput> = {}): GateInput => ({
  host: "home-pc.example.ts.net",
  allowedHosts: "home-pc.example.ts.net, 127.0.0.1:3000",
  method: "GET",
  isServerAction: false,
  path: "/bills",
  token: good,
  auth,
  production: true,
  ...over,
});

describe("proxy gate", () => {
  it("lets a signed-in request through", () => {
    expect(gate(req())).toEqual({ kind: "allow" });
  });

  it("refuses hosts that aren't allowed, even for the sign-in page (DNS rebinding)", () => {
    expect(gate(req({ host: "evil.example" }))).toEqual({ kind: "bad-host" });
    expect(gate(req({ host: "evil.example", path: "/sign-in" }))).toEqual({ kind: "bad-host" });
    expect(gate(req({ host: null }))).toEqual({ kind: "bad-host" });
    expect(gate(req({ host: "HOME-PC.example.ts.net" }))).toEqual({ kind: "allow" });
    expect(gate(req({ host: "127.0.0.1:3000" }))).toEqual({ kind: "allow" });
  });

  it("always allows loopback names (the PC itself, and Next's internal rewrites)", () => {
    for (const host of ["localhost:3000", "127.0.0.1:3311", "[::1]:3000", "localhost"]) {
      expect(gate(req({ host, allowedHosts: "home-pc.example.ts.net" }))).toEqual({ kind: "allow" });
    }
    for (const host of ["localhost.evil.example", "127.0.0.1.evil.example:3000", "evil.example:3000"]) {
      expect(gate(req({ host, allowedHosts: "home-pc.example.ts.net" }))).toEqual({ kind: "bad-host" });
    }
  });

  it("skips the host check when no hosts are configured (development)", () => {
    expect(gate(req({ allowedHosts: undefined, host: "anything:1234" }))).toEqual({ kind: "allow" });
    expect(gate(req({ allowedHosts: " , " , host: "anything" }))).toEqual({ kind: "allow" });
  });

  it("sends page requests without a valid session to sign-in, keeping where they were going", () => {
    expect(gate(req({ token: undefined, path: "/bills?tab=paused" }))).toEqual({ kind: "sign-in", next: "/bills?tab=paused" });
    expect(gate(req({ token: "v1.1.9999999999.forged" }))).toEqual({ kind: "sign-in", next: "/bills" });
  });

  it("answers server actions and other writes without a session with 401, never a redirect", () => {
    expect(gate(req({ token: undefined, method: "POST", isServerAction: true }))).toEqual({ kind: "unauthorized" });
    expect(gate(req({ token: undefined, method: "POST" }))).toEqual({ kind: "unauthorized" });
    expect(gate(req({ token: undefined, method: "DELETE" }))).toEqual({ kind: "unauthorized" });
  });

  it("always lets the sign-in page and its action through (on an allowed host)", () => {
    expect(gate(req({ token: undefined, path: "/sign-in?next=%2Fbills" }))).toEqual({ kind: "allow" });
    expect(gate(req({ token: undefined, path: "/api/sign-in", method: "POST" }))).toEqual({ kind: "allow" });
    expect(gate(req({ token: undefined, path: "/api/sign-in", method: "POST", host: "evil.example" }))).toEqual({ kind: "bad-host" });
    expect(gate(req({ token: undefined, path: "/sign-instructions" }))).toEqual({ kind: "sign-in", next: "/sign-instructions" });
  });

  it("with no passcode set: open in development, sign-in page (with setup steps) in production", () => {
    expect(gate(req({ auth: null, token: undefined, production: false }))).toEqual({ kind: "allow" });
    expect(gate(req({ auth: null, token: undefined, production: true }))).toEqual({ kind: "sign-in", next: "/bills" });
    expect(gate(req({ auth: null, token: undefined, production: true, method: "POST", isServerAction: true }))).toEqual({ kind: "unauthorized" });
  });
});
