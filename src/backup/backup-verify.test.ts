/** A backup that doesn't read back the same is deleted, and the failure is reported. */
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeAllConnections } from "@/db/client";
import { createProfile } from "@/profiles";
import * as fp from "@/profiles/fingerprint";
import { createBackup } from "./backup";

vi.mock("@/profiles/fingerprint", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/profiles/fingerprint")>();
  return { ...real, fingerprint: vi.fn(real.fingerprint) };
});

let root: string;
beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "finance-backup-verify-"));
  process.env.DATA_DIR = path.join(root, "data");
  await createProfile({ name: "Verify test" });
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("verifying a new backup", () => {
  it("deletes the file and throws when the read-back fingerprint differs", async () => {
    const real = (await vi.importActual<typeof import("@/profiles/fingerprint")>("@/profiles/fingerprint")).fingerprint;
    // 1st call: the copy taken for the backup. 2nd call: the copy read back from the written file.
    vi.mocked(fp.fingerprint)
      .mockImplementationOnce(real)
      .mockImplementationOnce(async (client) => ({ ...(await real(client)), digest: "000000000000" }));
    const backupDir = path.join(root, "backups");
    await expect(createBackup({ backupDir, passphrase: "orbit lantern meadow 42" })).rejects.toThrow(/didn't read back correctly, so it was deleted: .*doesn't match its fingerprint/);
    expect(readdirSync(backupDir)).toEqual([]);
    expect(readdirSync(path.join(root, "data", "backup-work"))).toEqual([]);
    expect(existsSync(path.join(root, "data", "backup-status.json"))).toBe(false); // createBackup alone records nothing
  });
});
