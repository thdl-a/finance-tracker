import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  readSimplefinCredentials,
  removeSimplefinCredentials,
  simplefinCredentialsPath,
  writeSimplefinCredentials,
} from "./credentials";

const SECRET = "s3cretPassw0rd";
const ACCESS = `https://user123:${SECRET}@beta-bridge.simplefin.org/simplefin`;
const PROFILE = "p_abc123def4";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-simplefin-"));
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});
const useDataDir = () => vi.stubEnv("DATA_DIR", dir);

describe("SimpleFIN credentials file", () => {
  it("lives in the profile's folder", () => {
    useDataDir();
    expect(simplefinCredentialsPath(PROFILE)).toBe(path.join(dir, "profiles", PROFILE, "simplefin.json"));
  });
  it("refuses ids that aren't profile ids (so a path can't escape the data folder)", () => {
    useDataDir();
    for (const bad of ["", "../p_abc123def4", "p_ABC123DEF4", "p_abc123def", "p_abc123def45", "p_abc/23def4", "x_abc123def4"]) {
      expect(() => simplefinCredentialsPath(bad)).toThrow(/Invalid profile id/);
      expect(() => readSimplefinCredentials(bad)).toThrow(/Invalid profile id/);
    }
  });
  it("round trips, overwrites, and removes", () => {
    useDataDir();
    expect(readSimplefinCredentials(PROFILE)).toBeNull();
    writeSimplefinCredentials(PROFILE, { accessUrl: ACCESS, claimedAt: "2026-12-10T12:00:00.000Z" });
    expect(readSimplefinCredentials(PROFILE)).toEqual({ accessUrl: ACCESS, claimedAt: "2026-12-10T12:00:00.000Z" });
    const replacement = ACCESS.replace("user123", "user456");
    writeSimplefinCredentials(PROFILE, { accessUrl: `  ${replacement}\n`, claimedAt: "2026-12-11T12:00:00.000Z" });
    expect(readSimplefinCredentials(PROFILE)).toEqual({ accessUrl: replacement, claimedAt: "2026-12-11T12:00:00.000Z" });
    // No temp files left behind.
    expect(readdirSync(path.join(dir, "profiles", PROFILE))).toEqual(["simplefin.json"]);
    expect(removeSimplefinCredentials(PROFILE)).toBe(true);
    expect(removeSimplefinCredentials(PROFILE)).toBe(false);
    expect(readSimplefinCredentials(PROFILE)).toBeNull();
  });
  it.skipIf(process.platform === "win32")("is readable by the owner only", () => {
    useDataDir();
    writeSimplefinCredentials(PROFILE, { accessUrl: ACCESS, claimedAt: "2026-12-10T12:00:00.000Z" });
    expect(statSync(simplefinCredentialsPath(PROFILE)).mode & 0o777).toBe(0o600);
    removeSimplefinCredentials(PROFILE);
  });
  it("refuses to save an unusable access URL, without echoing it", () => {
    useDataDir();
    for (const bad of [`https://user:${SECRET}@evil.example/simplefin`, "https://beta-bridge.simplefin.org/simplefin"]) {
      let message = "";
      try {
        writeSimplefinCredentials(PROFILE, { accessUrl: bad, claimedAt: "2026-12-10T12:00:00.000Z" });
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(SECRET);
    }
    expect(readSimplefinCredentials(PROFILE)).toBeNull();
  });
  it("a damaged file is an error that doesn't quote the file", () => {
    useDataDir();
    const file = simplefinCredentialsPath(PROFILE);
    mkdirSync(path.dirname(file), { recursive: true });
    for (const content of [`{"accessUrl": "${ACCESS}"`, JSON.stringify({ accessUrl: ACCESS }), `${ACCESS}`]) {
      writeFileSync(file, content);
      expect(() => readSimplefinCredentials(PROFILE)).toThrow(/damaged/);
      try {
        readSimplefinCredentials(PROFILE);
      } catch (e) {
        expect((e as Error).message).not.toContain(SECRET);
      }
    }
    expect(readFileSync(file, "utf8")).toContain(SECRET); // left alone for the user to inspect
    removeSimplefinCredentials(PROFILE);
  });
});
