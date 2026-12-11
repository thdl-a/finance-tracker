import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup, MAGIC, passphraseProblem, readBackupHeader } from "./crypto";

const PASS = "orbit lantern meadow 42";
const PLAIN = Buffer.from("Fictional Checking 1234.56 ".repeat(50), "utf8");
const NOW = new Date("2026-12-10T08:00:00Z");

/** The error a promise rejects with (fails the test if it resolves). */
async function failure(p: Promise<unknown>): Promise<Error & { code?: string }> {
  try {
    await p;
  } catch (err) {
    return err as Error & { code?: string };
  }
  throw new Error("expected a failure");
}

describe("backup encryption", () => {
  it("round-trips, and the file shows nothing of the contents", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    expect(file.subarray(0, MAGIC.length).toString("latin1")).toBe("FINBK1\n");
    expect(file.includes(Buffer.from("Fictional Checking"))).toBe(false);
    const { plain, header } = await decryptBackup(file, PASS);
    expect(plain.equals(PLAIN)).toBe(true);
    expect(header).toMatchObject({ version: 1, cipher: "aes-256-gcm", kdf: { name: "scrypt", N: 2 ** 15, r: 8, p: 1 }, createdAt: NOW.toISOString() });
  });

  it("uses a fresh salt and IV every time", async () => {
    const a = readBackupHeader(await encryptBackup(PLAIN, PASS, NOW)).header;
    const b = readBackupHeader(await encryptBackup(PLAIN, PASS, NOW)).header;
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
  });

  it("refuses a wrong passphrase with a clear message", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    const err = await failure(decryptBackup(file, "orbit lantern meadow 43"));
    expect(err.code).toBe("wrong_passphrase");
    expect(err.message).toMatch(/Wrong passphrase/);
  });

  it("detects a changed byte anywhere in the encrypted part or the tag", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    const { aadLength } = readBackupHeader(file);
    for (const at of [aadLength, aadLength + 100, file.length - 17, file.length - 1]) {
      const bad = Buffer.from(file);
      bad[at] ^= 0x01;
      const err = await failure(decryptBackup(bad, PASS));
      expect(err.code).toBe("damaged");
      expect(err.message).toMatch(/damaged or was changed/);
    }
  });

  it("detects a changed header (it is authenticated)", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    // Same length, still valid JSON: only the authentication can catch it.
    const edited = Buffer.from(file.toString("latin1").replace("2026-12-10T08:00:00.000Z", "2026-12-11T08:00:00.000Z"), "latin1");
    expect(edited.length).toBe(file.length);
    expect((await failure(decryptBackup(edited, PASS))).code).toBe("damaged");

    const { header } = readBackupHeader(file);
    const otherSalt = header.salt.replace(/^./, (c) => (c === "0" ? "1" : "0"));
    const saltEdited = Buffer.from(file.toString("latin1").replace(header.salt, otherSalt), "latin1");
    expect((await failure(decryptBackup(saltEdited, PASS))).code).toBe("wrong_passphrase");

    const broken = Buffer.from(file.toString("latin1").replace('"version":1', '"version":9'), "latin1");
    expect((await failure(decryptBackup(broken, PASS))).code).toBe("damaged");
  });

  it("refuses a cut-short file and a file that isn't a backup", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    expect((await failure(decryptBackup(file.subarray(0, readBackupHeader(file).aadLength + 5), PASS))).code).toBe("damaged");
    expect((await failure(decryptBackup(file.subarray(0, file.length - 1), PASS))).code).toBe("damaged");
    expect((await failure(decryptBackup(Buffer.from("SQLite format 3\0"), PASS))).code).toBe("not_a_backup");
    expect((await failure(decryptBackup(Buffer.alloc(0), PASS))).code).toBe("not_a_backup");
  });

  it("refuses a header asking for absurd scrypt memory", async () => {
    const file = await encryptBackup(PLAIN, PASS, NOW);
    const greedy = Buffer.from(file.toString("latin1").replace('"N":32768', '"N":1048576').replace('"r":8', '"r":32'), "latin1");
    expect((await failure(decryptBackup(greedy, PASS))).code).toBe("damaged");
  });

  it("needs a passphrase of 12+ characters to encrypt", async () => {
    expect(passphraseProblem("short one")).toMatch(/at least 12/);
    expect(passphraseProblem(PASS)).toBeNull();
    expect((await failure(encryptBackup(PLAIN, "   short   ", NOW))).code).toBe("bad_passphrase");
  });
});
