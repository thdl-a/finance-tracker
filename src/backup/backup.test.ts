import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeAllConnections, openDbFile } from "@/db/client";
import { createProfile, createRestorePoint, openProfileDb, paths } from "@/profiles";
import { fingerprint } from "@/profiles/fingerprint";
import { addAccount, updateBalances } from "@/services/setup";
import {
  BACKUP_NAME,
  backupAndPrune,
  backupFileName,
  backupSettings,
  createBackup,
  pruneBackups,
  readBackupArchive,
  readBackupStatus,
  restoreBackup,
  selectBackupsToDelete,
} from "./backup";

const PASS = "orbit lantern meadow 42";
const SECRET = "fictional-sync-token-0000";
let root: string;
let dataDir: string;
let backupDir: string;
const ids: string[] = [];

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), "finance-backup-"));
  dataDir = path.join(root, "data");
  backupDir = path.join(root, "backups");
  process.env.DATA_DIR = dataDir;

  const a = await createProfile({ name: "Backup test A" });
  const { db } = await openProfileDb(a.id);
  const checking = (await addAccount(db, { name: "Fictional Checking", type: "checking", balanceCents: 123_456, asOf: "2026-12-01" })).result;
  const savings = (await addAccount(db, { name: "Fictional Savings", type: "savings", balanceCents: 500_000, asOf: "2026-12-01" })).result;
  await updateBalances(db, [
    { accountId: checking.id, balanceCents: 98_765, asOf: "2026-12-05" },
    { accountId: savings.id, balanceCents: 510_000, asOf: "2026-12-05" },
  ]);
  await createRestorePoint(a.id, "before test");
  const b = await createProfile({ name: "Backup test B" });
  ids.push(a.id, b.id);

  // Files that must never be in a backup.
  writeFileSync(path.join(dataDir, "auth.json"), JSON.stringify({ secret: SECRET }));
  writeFileSync(path.join(paths.profileDir(a.id), "simplefin.json"), JSON.stringify({ accessUrl: SECRET }));
  writeFileSync(path.join(dataDir, "fx-cache.json"), JSON.stringify({ note: SECRET }));
});

afterAll(async () => {
  await closeAllConnections();
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

async function liveDigests() {
  return Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await fingerprint((await openProfileDb(id)).client)).digest])));
}

describe("backup and restore", () => {
  let file: string;

  it("backs up every profile to one encrypted file, with fingerprints matching the live data", async () => {
    const r = await createBackup({ backupDir, passphrase: PASS, now: new Date(2026, 11, 10, 2, 0, 5) });
    file = r.file;
    expect(path.basename(file)).toBe("finance-backup-2026-12-10_020005.fbk");
    expect(path.basename(file)).toMatch(BACKUP_NAME);
    expect(readdirSync(backupDir)).toEqual([path.basename(file)]); // no temp file left
    expect(readdirSync(path.join(dataDir, "backup-work"))).toEqual([]); // no unencrypted copies left
    expect(Object.fromEntries(r.profiles.map((p) => [p.id, p.digest]))).toEqual(await liveDigests());
    expect(r.profiles.map((p) => p.name)).toEqual(["Backup test A", "Backup test B"]);
    expect(r.profiles.every((p) => p.integrity === "ok")).toBe(true);
    expect(readFileSync(file).includes(Buffer.from("Fictional Checking"))).toBe(false);
  });

  it("holds only the profile list and the databases: no passcode, secrets, restore points or caches", async () => {
    const archive = await readBackupArchive(readFileSync(file), PASS);
    expect(archive.files.map((f) => f.path).sort()).toEqual(["profiles.json", ...ids.map((id) => `profiles/${id}/finance.db`)].sort());
    expect(Object.keys(archive.fingerprints).sort()).toEqual([...ids].sort());
    for (const f of archive.files) expect(Buffer.from(f.data, "base64").includes(Buffer.from(SECRET))).toBe(false);
  });

  it("restores into a new folder: same profile list, same fingerprints", async () => {
    const target = path.join(root, "restored");
    const r = await restoreBackup({ file, passphrase: PASS, targetDir: target });
    const live = await liveDigests();
    expect(Object.fromEntries(r.profiles.map((p) => [p.id, p.digest]))).toEqual(live);
    expect(readFileSync(path.join(target, "profiles.json")).equals(readFileSync(paths.registry()))).toBe(true);
    expect(readdirSync(target).sort()).toEqual(["profiles", "profiles.json"]);
    expect(readdirSync(path.join(target, "profiles", ids[0]))).toEqual(["finance.db"]);
    // Check independently of the restore's own verification.
    for (const id of ids) {
      const open = openDbFile(path.join(target, "profiles", id, "finance.db"));
      const fp = await fingerprint(open.client);
      open.client.close();
      expect(fp.integrity).toBe("ok");
      expect(fp.digest).toBe(live[id]);
    }
    const a = openDbFile(path.join(target, "profiles", ids[0], "finance.db"));
    const names = (await a.client.execute("SELECT name FROM accounts ORDER BY name")).rows.map((row) => row.name);
    a.client.close();
    expect(names).toEqual(["Fictional Checking", "Fictional Savings"]);
  });

  it("refuses a folder that isn't empty, and writes nothing there", async () => {
    const target = path.join(root, "not-empty");
    mkdirSync(target);
    writeFileSync(path.join(target, "keep.txt"), "mine");
    await expect(restoreBackup({ file, passphrase: PASS, targetDir: target })).rejects.toThrow(/isn't empty/);
    expect(readdirSync(target)).toEqual(["keep.txt"]);
    await expect(restoreBackup({ file, passphrase: PASS, targetDir: dataDir })).rejects.toThrow(/isn't empty/);
  });

  it("a wrong passphrase or a changed file restores nothing", async () => {
    const target = path.join(root, "never");
    await expect(restoreBackup({ file, passphrase: "orbit lantern meadow 43", targetDir: target })).rejects.toThrow(/Wrong passphrase/);
    const bad = Buffer.from(readFileSync(file));
    bad[bad.length - 40] ^= 0xff;
    const badFile = path.join(root, "changed.fbk");
    writeFileSync(badFile, bad);
    await expect(restoreBackup({ file: badFile, passphrase: PASS, targetDir: target })).rejects.toThrow(/damaged or was changed/);
    expect(existsSync(target)).toBe(false);
  });

  it("two backups in the same second get different names", async () => {
    const now = new Date(2026, 11, 10, 2, 0, 5);
    const r = await createBackup({ backupDir, passphrase: PASS, now });
    expect(path.basename(r.file)).toBe("finance-backup-2026-12-10_020005-2.fbk");
    expect(path.basename(r.file)).toMatch(BACKUP_NAME);
    rmSync(r.file);
  });

  it("refuses a backup folder inside the data folder, and a short passphrase", async () => {
    await expect(createBackup({ backupDir: path.join(dataDir, "backups"), passphrase: PASS })).rejects.toThrow(/outside the data folder/);
    await expect(createBackup({ backupDir, passphrase: "too short" })).rejects.toThrow(/at least 12/);
    const aFile = path.join(root, "a-file");
    writeFileSync(aFile, "x");
    await expect(createBackup({ backupDir: aFile, passphrase: PASS })).rejects.toThrow(/Can't use the backup folder/);
    expect(readdirSync(path.join(dataDir, "backup-work"))).toEqual([]);
  });
});

describe("backup status", () => {
  it("is empty before any backup, then records success, and a failure without losing the last success", async () => {
    const statusFile = path.join(dataDir, "backup-status.json");
    rmSync(statusFile, { force: true });
    expect(readBackupStatus()).toEqual({ lastSuccessAt: null, lastFile: null, lastError: null, lastErrorAt: null });

    const dir = path.join(root, "status-backups");
    const ok = await backupAndPrune({ backupDir: dir, passphrase: PASS }, new Date(2026, 11, 11, 2, 0, 0));
    const afterOk = readBackupStatus();
    expect(afterOk).toMatchObject({ lastSuccessAt: ok.createdAt, lastFile: ok.file, lastError: null, lastErrorAt: null });

    await expect(backupAndPrune({ backupDir: "relative/folder", passphrase: PASS })).rejects.toThrow(/full path/);
    const afterFail = readBackupStatus();
    expect(afterFail.lastSuccessAt).toBe(ok.createdAt);
    expect(afterFail.lastFile).toBe(ok.file);
    expect(afterFail.lastError).toMatch(/full path/);
    expect(afterFail.lastErrorAt).not.toBeNull();

    writeFileSync(statusFile, "{ not json");
    expect(readBackupStatus().lastSuccessAt).toBeNull();
  });
});

describe("backup settings", () => {
  const data = path.resolve(tmpdir(), "settings-data");
  const dir = path.resolve(tmpdir(), "settings-backups");
  const settings = (env: Record<string, string>) => backupSettings(env, data);

  it("is off until both BACKUP_DIR and BACKUP_PASSPHRASE are set", () => {
    expect(settings({})).toEqual({ state: "off" });
    expect(settings({ BACKUP_DIR: "", BACKUP_PASSPHRASE: "" })).toEqual({ state: "off" });
    expect(settings({ BACKUP_DIR: dir })).toMatchObject({ state: "invalid", problem: expect.stringMatching(/BACKUP_PASSPHRASE isn't/) });
    expect(settings({ BACKUP_PASSPHRASE: PASS })).toMatchObject({ state: "invalid", problem: expect.stringMatching(/BACKUP_DIR isn't/) });
  });

  it("runs after 2 a.m. by default", () => {
    expect(settings({ BACKUP_DIR: dir, BACKUP_PASSPHRASE: PASS })).toEqual({ state: "ok", config: { backupDir: dir, passphrase: PASS, hour: 2 } });
    expect(settings({ BACKUP_DIR: dir, BACKUP_PASSPHRASE: PASS, BACKUP_HOUR: "23" })).toMatchObject({ state: "ok", config: { hour: 23 } });
  });

  it("explains what's wrong", () => {
    const bad = (env: Record<string, string>) => {
      const s = settings({ BACKUP_DIR: dir, BACKUP_PASSPHRASE: PASS, ...env });
      return s.state === "invalid" ? s.problem : s.state;
    };
    expect(bad({ BACKUP_DIR: "backups" })).toMatch(/full path/);
    expect(bad({ BACKUP_DIR: path.join(data, "backups") })).toMatch(/outside the data folder/);
    expect(bad({ BACKUP_DIR: data })).toMatch(/outside the data folder/);
    expect(bad({ BACKUP_PASSPHRASE: "short" })).toMatch(/at least 12/);
    for (const p of ["orbit lantern #42", "orbit lantern $HOME", 'orbit "lantern" 42', "orbit lantern 42 "]) expect(bad({ BACKUP_PASSPHRASE: p })).toMatch(/can't contain/);
    for (const h of ["24", "-1", "2.5", "two"]) expect(bad({ BACKUP_HOUR: h })).toMatch(/BACKUP_HOUR/);
  });
});

describe("pruning", () => {
  const name = (y: number, m: number, d: number, n = 1) => backupFileName(new Date(y, m - 1, d, 2, 0, 0), n);
  /** One backup a day for `days` days up to and including the given date. */
  const daily = (y: number, m: number, d: number, days: number) =>
    Array.from({ length: days }, (_, i) => {
      const t = new Date(y, m - 1, d - i, 2, 0, 0);
      return backupFileName(t);
    });

  it("keeps everything while there are 30 or fewer", () => {
    expect(selectBackupsToDelete(daily(2026, 12, 10, 30), new Date(2026, 11, 10, 3))).toEqual([]);
  });

  it("keeps the 30 newest plus the newest of each of the last 12 months", () => {
    const names = daily(2026, 12, 10, 400); // back to early November 2025
    const del = selectBackupsToDelete(names, new Date(2026, 11, 10, 3));
    const kept = names.filter((n) => !del.includes(n)).sort();
    const newest30 = [...names].sort().slice(-30);
    // The 30 newest reach back into November 2026; then the last day of each month Oct 2026 ... Jan 2026.
    const monthEnds = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((m) => name(2026, m, new Date(2026, m, 0).getDate()));
    expect(kept).toEqual([...monthEnds, ...newest30].sort());
    expect(kept).toHaveLength(40);
    expect(del).toHaveLength(360);
    expect(del).toContain(name(2025, 12, 31)); // December 2025 is 12 months back: not kept
  });

  it("keeps a month's newest even after a gap of many months", () => {
    const names = [name(2026, 3, 1), name(2026, 3, 15), name(2025, 11, 30), ...daily(2026, 12, 10, 30)];
    expect(selectBackupsToDelete(names, new Date(2026, 11, 10, 3)).sort()).toEqual([name(2025, 11, 30), name(2026, 3, 1)].sort());
  });

  it("ignores files that aren't backups, and orders same-second backups by their counter", () => {
    const names = ["notes.txt", "finance-backup-2026-12-10_020000.fbk.tmp", "Finance-Backup-2026-12-10_020000.fbk", name(2026, 12, 10), name(2026, 12, 10, 2)];
    expect(selectBackupsToDelete(names, new Date(2026, 11, 10, 3), 1, 0)).toEqual([name(2026, 12, 10)]);
  });

  it("deletes old backups and stale temp files on disk, nothing else", () => {
    const dir = path.join(root, "prune");
    mkdirSync(dir);
    const names = daily(2026, 12, 10, 35);
    for (const n of names) writeFileSync(path.join(dir, n), "x");
    const staleTmp = `${name(2026, 11, 1)}.tmp`;
    const freshTmp = `${name(2026, 12, 10)}.tmp`;
    for (const n of [staleTmp, freshTmp, "notes.txt"]) writeFileSync(path.join(dir, n), "x");
    const now = new Date(2026, 11, 10, 3);
    const old = new Date(2026, 10, 1);
    utimesSync(path.join(dir, staleTmp), old, old);
    utimesSync(path.join(dir, freshTmp), now, now);

    const { deleted, failed } = pruneBackups(dir, now);
    expect(failed).toEqual([]);
    // 35 daily backups Nov 6 - Dec 10: the 5 oldest go (November's newest, Nov 30, is among the 30 kept).
    expect(deleted.sort()).toEqual([name(2026, 11, 6), name(2026, 11, 7), name(2026, 11, 8), name(2026, 11, 9), name(2026, 11, 10), staleTmp].sort());
    expect(readdirSync(dir)).toContain("notes.txt");
    expect(readdirSync(dir)).toContain(freshTmp);
    expect(pruneBackups(path.join(root, "no-such-folder"), now)).toEqual({ deleted: [], failed: [] });
  });
});

describe("backup and prune", () => {
  it("a pruning failure is recorded but doesn't fail the backup", async () => {
    const dir = path.join(root, "prune-fail");
    mkdirSync(dir);
    // Folders with backup names can't be unlinked: pruning fails on the oldest, Dec 1.
    for (let d = 1; d <= 30; d++) mkdirSync(path.join(dir, backupFileName(new Date(2026, 11, d, 2, 0, 0))));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await backupAndPrune({ backupDir: dir, passphrase: PASS }, new Date(2027, 0, 20, 2, 0, 0));
    err.mockRestore();
    expect(existsSync(r.file)).toBe(true);
    const status = readBackupStatus();
    expect(status.lastSuccessAt).toBe(r.createdAt);
    expect(status.lastError).toMatch(/Backed up, but couldn't remove old backups: couldn't delete finance-backup-2026-12-01_020000\.fbk/);
    expect(status.lastErrorAt! >= status.lastSuccessAt!).toBe(true); // the History page shows it after the success
  });
});
