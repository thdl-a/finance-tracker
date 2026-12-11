import { mkdtempSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  authFilePath,
  createAuthFile,
  issueToken,
  lockoutSeconds,
  passcodeProblem,
  readAuthFile,
  removeAuthFile,
  safeNextPath,
  verifyPasscode,
  verifyToken,
  writeAuthFile,
} from "./core";

const NOW = Date.parse("2026-12-10T12:00:00Z");

describe("passcode", () => {
  const file = createAuthFile("correct horse", null);

  it("verifies the right passcode and rejects others", () => {
    expect(verifyPasscode("correct horse", file)).toBe(true);
    expect(verifyPasscode("correct hors", file)).toBe(false);
    expect(verifyPasscode("", file)).toBe(false);
  });
  it("never stores the passcode itself", () => {
    expect(JSON.stringify(file)).not.toContain("correct horse");
  });
  it("needs at least 8 characters", () => {
    expect(passcodeProblem("1234567")).toMatch(/at least 8/);
    expect(passcodeProblem("12345678")).toBeNull();
    expect(() => createAuthFile("short", null)).toThrow(/at least 8/);
  });
  it("a new passcode bumps the generation", () => {
    expect(file.generation).toBe(1);
    expect(createAuthFile("another one", file).generation).toBe(2);
  });
});

describe("session tokens", () => {
  const file = createAuthFile("correct horse", null);

  it("accepts a fresh token and rejects it once expired", () => {
    const t = issueToken(file, 60, NOW);
    expect(verifyToken(t, file, NOW)).toBe(true);
    expect(verifyToken(t, file, NOW + 59_000)).toBe(true);
    expect(verifyToken(t, file, NOW + 60_000)).toBe(false);
  });
  it("rejects tampering: a later expiry or a changed signature", () => {
    const [v, gen, exp, sig] = issueToken(file, 60, NOW).split(".");
    expect(verifyToken([v, gen, String(Number(exp) + 999_999), sig].join("."), file, NOW)).toBe(false);
    expect(verifyToken([v, gen, exp, sig.slice(0, -2) + (sig.endsWith("A") ? "BB" : "AA")].join("."), file, NOW)).toBe(false);
    expect(verifyToken("garbage", file, NOW)).toBe(false);
    expect(verifyToken(undefined, file, NOW)).toBe(false);
  });
  it("a new passcode signs out every device", () => {
    const t = issueToken(file, 60, NOW);
    const next = createAuthFile("new passcode", file);
    expect(verifyToken(t, next, NOW)).toBe(false);
  });
  it("a token from another install doesn't work", () => {
    const other = createAuthFile("correct horse", null); // same passcode, different secret
    expect(verifyToken(issueToken(other, 60, NOW), file, NOW)).toBe(false);
  });
});

describe("auth file on disk", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "auth-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const f = authFilePath(dir);

  it("is null until a passcode is set, then reads back, then is gone again", () => {
    expect(readAuthFile(f)).toBeNull();
    const a = createAuthFile("correct horse", null);
    writeAuthFile(f, a);
    expect(readAuthFile(f)).toEqual(a);
    const b = createAuthFile("new passcode", a);
    writeAuthFile(f, b);
    utimesSync(f, new Date(), new Date(Date.now() + 5000)); // make sure the cached copy is seen as stale
    expect(readAuthFile(f)?.generation).toBe(2);
    removeAuthFile(f);
    expect(readAuthFile(f)).toBeNull();
  });
});

describe("helpers", () => {
  it("locks out after 5 wrong tries, doubling up to 15 minutes", () => {
    expect([0, 4, 5, 6, 7].map(lockoutSeconds)).toEqual([0, 0, 30, 60, 120]);
    expect(lockoutSeconds(30)).toBe(900);
  });
  it("only follows same-site paths after sign-in", () => {
    expect(safeNextPath("/bills?tab=paused")).toBe("/bills?tab=paused");
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "bills", "/sign-in"]) expect(safeNextPath(bad)).toBe("/");
  });
});
