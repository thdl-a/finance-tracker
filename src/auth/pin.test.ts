import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { afterFailure, createPin, IDLE_SECONDS, issueUnlock, pinProblem, pinWaitSeconds, readPinOf, secondsToWait, unlockProfileId, verifyPin, verifyUnlock } from "./pin";

describe("profile PINs", () => {
  it("takes exactly 4 digits", () => {
    expect(pinProblem("1234")).toBeNull();
    for (const bad of ["123", "12345", "12a4", " 1234", ""]) expect(pinProblem(bad)).toMatch(/4 digits/);
    expect(() => createPin("12", null)).toThrow(/4 digits/);
  });

  it("stores a hash, never the PIN, and checks it", () => {
    const rec = createPin("4321", null);
    expect(JSON.stringify(rec)).not.toContain("4321");
    expect(verifyPin("4321", rec)).toBe(true);
    expect(verifyPin("4322", rec)).toBe(false);
    expect(verifyPin("abcd", rec)).toBe(false);
  });

  it("waits longer after each wrong PIN from the third on, up to an hour", () => {
    expect([0, 1, 2].map(pinWaitSeconds)).toEqual([0, 0, 0]);
    expect(pinWaitSeconds(3)).toBe(30);
    expect(pinWaitSeconds(4)).toBe(60);
    expect(pinWaitSeconds(5)).toBe(120);
    expect(pinWaitSeconds(30)).toBe(3600);
    let rec = createPin("1111", null);
    const now = Date.parse("2026-12-17T12:00:00Z");
    rec = afterFailure(afterFailure(rec, now), now);
    expect(secondsToWait(rec, now)).toBe(0);
    rec = afterFailure(rec, now);
    expect(secondsToWait(rec, now)).toBe(30);
    expect(secondsToWait(rec, now + 31_000)).toBe(0);
  });

  it("unlocks one profile for 5 minutes; a new PIN locks it everywhere", () => {
    const rec = createPin("1234", null);
    const now = Date.parse("2026-12-17T12:00:00Z");
    const token = issueUnlock("p_aaaaaaaaaa", rec, now);
    expect(unlockProfileId(token)).toBe("p_aaaaaaaaaa");
    expect(verifyUnlock(token, "p_aaaaaaaaaa", rec, now + (IDLE_SECONDS - 1) * 1000)).toBe(true);
    expect(verifyUnlock(token, "p_aaaaaaaaaa", rec, now + IDLE_SECONDS * 1000)).toBe(false);
    expect(verifyUnlock(token, "p_bbbbbbbbbb", rec, now)).toBe(false);
    expect(verifyUnlock(token.replace("p_aaaaaaaaaa", "p_bbbbbbbbbb"), "p_bbbbbbbbbb", rec, now)).toBe(false);
    expect(verifyUnlock(token.slice(0, -2) + "xx", "p_aaaaaaaaaa", rec, now)).toBe(false);
    expect(verifyUnlock(token, "p_aaaaaaaaaa", createPin("1234", rec), now)).toBe(false);
    expect(verifyUnlock(undefined, "p_aaaaaaaaaa", rec, now)).toBe(false);
  });

  it("reads a profile's PIN record from profiles.json", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "finance-pin-"));
    try {
      const rec = createPin("9999", null);
      writeFileSync(path.join(dir, "profiles.json"), JSON.stringify({ version: 1, profiles: [{ id: "p_a", pin: rec }, { id: "p_b", pin: null }, { id: "p_c" }] }));
      expect(readPinOf(dir, "p_a")?.hash).toBe(rec.hash);
      expect(readPinOf(dir, "p_b")).toBeNull();
      expect(readPinOf(dir, "p_c")).toBeNull();
      expect(readPinOf(dir, "p_x")).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
