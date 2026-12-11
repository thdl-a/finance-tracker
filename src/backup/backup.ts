/**
 * Encrypted backups of every profile, made while the app runs (nightly job and `npm run backup`).
 *
 * A backup file (<BACKUP_DIR>/finance-backup-YYYY-MM-DD_HHmmss.fbk, local time) holds, encrypted with
 * the backup passphrase (see ./crypto.ts), a gzipped JSON archive:
 *
 *   { format: "finance-backup", version: 1, createdAt,
 *     files: [{ path: "profiles.json" | "profiles/<id>/finance.db", sha256, size, data (base64) }],
 *     fingerprints: { <id>: fingerprint of that database (see @/profiles/fingerprint) } }
 *
 * Only the profile list and each profile's database are included. Not included: auth.json (the
 * passcode), bank-sync secrets, restore points, trash and caches.
 *
 * Each database is copied with SQLite's `VACUUM INTO` (consistent while the app is using it) into a
 * work folder inside DATA_DIR, so unencrypted copies never leave the data folder. After writing, the
 * file is read back, decrypted and checked (sha256, integrity check, fingerprints); if that fails, it
 * is deleted. Restoring only ever writes into an empty folder, never into the live data folder.
 */
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { z } from "zod";
import { openDbFile, releaseFileHandles } from "@/db/client";
import { dataDir } from "@/db/env";
import { openProfileDb, paths } from "@/profiles";
import { fingerprint, type Fingerprint } from "@/profiles/fingerprint";
import { withFileRetry, writeFileAtomic } from "@/profiles/fs-retry";
import { decryptBackup, encryptBackup, passphraseProblem } from "./crypto";

// ---------------------------------------------------------------- settings

export interface BackupConfig {
  backupDir: string;
  passphrase: string;
  /** Local hour (0-23) after which the nightly backup runs. */
  hour: number;
}

export type BackupSettings = { state: "off" } | { state: "invalid"; problem: string } | { state: "ok"; config: BackupConfig };

export const DEFAULT_BACKUP_HOUR = 2;

/** True when `child` is `parent` or inside it. */
function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

/** Why backups can't go to this folder, or null if it's fine. */
export function backupDirProblem(backupDir: string, root = dataDir()): string | null {
  if (!path.isAbsolute(backupDir)) return `BACKUP_DIR must be a full path (it is "${backupDir}").`;
  if (isInside(path.resolve(backupDir), path.resolve(root))) return "BACKUP_DIR must be outside the data folder (DATA_DIR), so a backup survives losing it.";
  return null;
}

/**
 * Settings files are read three ways (the Windows server script, Next.js and the npm scripts), and
 * they treat #, $, quotes and outer spaces differently. A passphrase with them could encrypt backups
 * with something other than what's in the password manager, so they aren't allowed here.
 */
function envPassphraseProblem(passphrase: string): string | null {
  if (/[#$"'`\\]/.test(passphrase) || passphrase !== passphrase.trim()) {
    return "BACKUP_PASSPHRASE can't contain # $ quotes or backslashes, or start or end with a space (settings files would change it). Several random words work well.";
  }
  return null;
}

/** The backup settings from the environment (BACKUP_DIR, BACKUP_PASSPHRASE, BACKUP_HOUR). */
export function backupSettings(env: Record<string, string | undefined> = process.env, root = dataDir()): BackupSettings {
  const backupDir = env.BACKUP_DIR?.trim() ?? "";
  const passphrase = env.BACKUP_PASSPHRASE ?? "";
  if (!backupDir && !passphrase) return { state: "off" };
  if (!backupDir) return { state: "invalid", problem: "BACKUP_PASSPHRASE is set but BACKUP_DIR isn't." };
  if (!passphrase) return { state: "invalid", problem: "BACKUP_DIR is set but BACKUP_PASSPHRASE isn't." };
  const problem = backupDirProblem(backupDir, root) ?? passphraseProblem(passphrase) ?? envPassphraseProblem(passphrase);
  if (problem) return { state: "invalid", problem };
  const rawHour = env.BACKUP_HOUR?.trim();
  const hour = rawHour ? Number(rawHour) : DEFAULT_BACKUP_HOUR;
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return { state: "invalid", problem: `BACKUP_HOUR must be a whole hour from 0 to 23 (it is "${rawHour}").` };
  return { state: "ok", config: { backupDir, passphrase, hour } };
}

// ---------------------------------------------------------------- file names

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** finance-backup-YYYY-MM-DD_HHmmss.fbk, or ...-2.fbk etc. if two are made in the same second. */
export const BACKUP_NAME = /^finance-backup-(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})(?:-(\d{1,4}))?\.fbk$/;
const TEMP_NAME = /^finance-backup-\d{4}-\d{2}-\d{2}_\d{6}(?:-\d{1,4})?\.fbk\.tmp$/;

export function backupFileName(now: Date, n = 1): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `finance-backup-${stamp}${n > 1 ? `-${n}` : ""}.fbk`;
}

/** Sortable key (time stamp, then the same-second counter), or null for other files. */
function sortKey(name: string): string | null {
  const m = BACKUP_NAME.exec(name);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, n] = m;
  return `${y}${mo}${d}${h}${mi}${s}${pad(Number(n ?? 1), 4)}`;
}

// ---------------------------------------------------------------- archive

const REGISTRY_PATH = "profiles.json";
const DB_PATH = /^profiles\/(p_[a-z0-9]{10})\/finance\.db$/;
const dbPath = (id: string) => `profiles/${id}/finance.db`;

const FingerprintSchema = z.object({
  integrity: z.string(),
  tables: z.record(z.string(), z.number()),
  latestBalancesCents: z.number(),
  digest: z.string(),
});

const ArchiveSchema = z.object({
  format: z.literal("finance-backup"),
  version: z.literal(1),
  createdAt: z.string(),
  files: z.array(
    z.object({
      path: z.string().refine((p) => p === REGISTRY_PATH || DB_PATH.test(p), "unexpected file in backup"),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
      size: z.number().int().nonnegative(),
      data: z.string(),
    }),
  ),
  fingerprints: z.record(z.string(), FingerprintSchema),
});
export type BackupArchive = z.infer<typeof ArchiveSchema>;

const RegistryIdsSchema = z.object({ profiles: z.array(z.object({ id: z.string().regex(/^p_[a-z0-9]{10}$/), name: z.string() })) });

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

export interface BackupProfileSummary {
  id: string;
  name: string;
  digest: string;
  integrity: string;
}

/** Decrypt a backup file's bytes and read its archive (nothing is written). */
export async function readBackupArchive(file: Buffer, passphrase: string): Promise<BackupArchive> {
  const { plain } = await decryptBackup(file, passphrase);
  let json: unknown;
  try {
    json = JSON.parse(gunzipSync(plain).toString("utf8"));
  } catch {
    throw new Error("The backup decrypted, but its contents can't be read.");
  }
  const parsed = ArchiveSchema.safeParse(json);
  if (!parsed.success) throw new Error("The backup decrypted, but its contents aren't in the expected format (made by a newer version of the app?).");
  return parsed.data;
}

/**
 * Write the archive's files into `dir` (which must be empty), then check every one: sha256, SQLite
 * integrity check and fingerprint against those recorded at backup time. Throws on any mismatch.
 */
async function unpackAndVerify(archive: BackupArchive, dir: string): Promise<BackupProfileSummary[]> {
  const registry = archive.files.find((f) => f.path === REGISTRY_PATH);
  if (!registry) throw new Error("The backup has no profile list (profiles.json).");
  const seen = new Set<string>();
  for (const f of archive.files) {
    if (seen.has(f.path)) throw new Error(`The backup lists ${f.path} twice.`);
    seen.add(f.path);
    const data = Buffer.from(f.data, "base64");
    if (data.length !== f.size || sha256(data) !== f.sha256) throw new Error(`${f.path} in the backup doesn't match its checksum.`);
    const dest = path.join(dir, ...f.path.split("/"));
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileDurable(dest, data);
    if (sha256(readFileSync(dest)) !== f.sha256) throw new Error(`${f.path} didn't read back correctly after writing it.`);
  }

  const reg = RegistryIdsSchema.parse(JSON.parse(Buffer.from(registry.data, "base64").toString("utf8")));
  const dbIds = archive.files.flatMap((f) => DB_PATH.exec(f.path)?.[1] ?? []);
  const regIds = reg.profiles.map((p) => p.id);
  if (dbIds.length !== regIds.length || regIds.some((id) => !dbIds.includes(id))) throw new Error("The backup's profile list and its databases don't match.");

  const out: BackupProfileSummary[] = [];
  for (const p of reg.profiles) {
    const expected = archive.fingerprints[p.id];
    if (!expected) throw new Error(`The backup has no fingerprint for profile ${p.id}.`);
    const actual = await fingerprintFile(path.join(dir, "profiles", p.id, "finance.db"));
    if (actual.integrity !== "ok") throw new Error(`Profile ${p.id} failed SQLite's integrity check: ${actual.integrity}`);
    if (actual.digest !== expected.digest) throw new Error(`Profile ${p.id} doesn't match its fingerprint (${actual.digest}, expected ${expected.digest}).`);
    out.push({ id: p.id, name: p.name, digest: actual.digest, integrity: actual.integrity });
  }
  return out;
}

/** Fingerprint a database file with its own short-lived connection (not the app's cache). */
async function fingerprintFile(file: string): Promise<Fingerprint> {
  const open = openDbFile(file);
  try {
    return await fingerprint(open.client);
  } finally {
    open.client.close();
    await releaseFileHandles(); // Windows: let the file be moved or deleted afterwards
  }
}

/** Write and flush to disk, so a power cut right after can't leave a renamed but empty file. */
function writeFileDurable(file: string, data: Buffer) {
  const fd = openSync(file, "wx");
  try {
    let off = 0;
    while (off < data.length) off += writeSync(fd, data, off, data.length - off);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

// ---------------------------------------------------------------- create

/** Unencrypted working copies live here while a backup is made, then are deleted. */
const workRoot = () => path.join(dataDir(), "backup-work");
const STALE_MS = 24 * 60 * 60 * 1000;

/** Remove work folders a crash or a stopped server left behind (older than a day, so never a running backup's). */
function removeStaleWork(now: Date) {
  const root = workRoot();
  if (!existsSync(root)) return;
  for (const name of readdirSync(root)) {
    const dir = path.join(root, name);
    try {
      if (now.getTime() - statSync(dir).mtimeMs > STALE_MS) removeDir(dir);
    } catch {
      // gone already, or still locked: try again next time
    }
  }
}

export interface BackupResult {
  file: string;
  createdAt: string;
  sizeBytes: number;
  profiles: BackupProfileSummary[];
}

/** Back up every profile in DATA_DIR to an encrypted file in `backupDir`, and check it reads back. */
export async function createBackup(opts: { backupDir: string; passphrase: string; now?: Date }): Promise<BackupResult> {
  const now = opts.now ?? new Date();
  const problem = backupDirProblem(opts.backupDir) ?? passphraseProblem(opts.passphrase);
  if (problem) throw new Error(problem);
  if (!existsSync(paths.registry())) throw new Error(`Nothing to back up: there is no profile list in ${dataDir()}.`);
  try {
    mkdirSync(opts.backupDir, { recursive: true });
  } catch (err) {
    throw new Error(`Can't use the backup folder ${opts.backupDir}: ${err instanceof Error ? err.message : String(err)}`);
  }

  removeStaleWork(now);
  mkdirSync(workRoot(), { recursive: true });
  const work = mkdtempSync(path.join(workRoot(), "run-"));
  let tmp: string | null = null;
  try {
    // 1. Copy the profile list and each database (VACUUM INTO is consistent while the app runs).
    const registryBytes = readFileSync(paths.registry());
    const reg = RegistryIdsSchema.parse(JSON.parse(registryBytes.toString("utf8")));
    const files: BackupArchive["files"] = [{ path: REGISTRY_PATH, sha256: sha256(registryBytes), size: registryBytes.length, data: registryBytes.toString("base64") }];
    const fingerprints: Record<string, Fingerprint> = {};
    const profiles: BackupProfileSummary[] = [];
    for (const p of reg.profiles) {
      const copy = path.join(work, "copy", p.id, "finance.db");
      mkdirSync(path.dirname(copy), { recursive: true });
      const { client } = await openProfileDb(p.id);
      await client.execute({ sql: "VACUUM INTO ?", args: [copy] });
      const fp = await fingerprintFile(copy);
      if (fp.integrity !== "ok") throw new Error(`Profile "${p.name}" (${p.id}) failed SQLite's integrity check: ${fp.integrity}`);
      const data = readFileSync(copy);
      files.push({ path: dbPath(p.id), sha256: sha256(data), size: data.length, data: data.toString("base64") });
      fingerprints[p.id] = fp;
      profiles.push({ id: p.id, name: p.name, digest: fp.digest, integrity: fp.integrity });
    }
    const archive: BackupArchive = { format: "finance-backup", version: 1, createdAt: now.toISOString(), files, fingerprints };

    // 2. Encrypt and write: temp file, flushed, then renamed into place.
    const encrypted = await encryptBackup(gzipSync(Buffer.from(JSON.stringify(archive), "utf8")), opts.passphrase, now);
    let n = 1;
    while (existsSync(path.join(opts.backupDir, backupFileName(now, n))) || existsSync(path.join(opts.backupDir, backupFileName(now, n) + ".tmp"))) n++;
    const file = path.join(opts.backupDir, backupFileName(now, n));
    tmp = file + ".tmp";
    writeFileDurable(tmp, encrypted);
    withFileRetry(() => renameSync(tmp!, file));
    tmp = null;

    // 3. Read it back from disk and check everything, or delete it.
    try {
      const readBack = await readBackupArchive(readFileSync(file), opts.passphrase);
      const verified = await unpackAndVerify(readBack, path.join(work, "verify"));
      for (const p of profiles) {
        if (verified.find((v) => v.id === p.id)?.digest !== p.digest) throw new Error(`Profile ${p.id} read back with a different fingerprint.`);
      }
    } catch (err) {
      withFileRetry(() => rmSync(file, { force: true }));
      throw new Error(`The backup didn't read back correctly, so it was deleted: ${err instanceof Error ? err.message : String(err)}`);
    }
    return { file, createdAt: archive.createdAt, sizeBytes: encrypted.length, profiles };
  } finally {
    if (tmp) rmSync(tmp, { force: true });
    await releaseFileHandles();
    removeDir(work);
  }
}

// ---------------------------------------------------------------- restore

export interface RestoreResult {
  createdAt: string;
  targetDir: string;
  profiles: BackupProfileSummary[];
}

/**
 * Restore a backup file into `targetDir`, which must be empty or not exist yet: never into a data
 * folder in use. Writes profiles.json and profiles/<id>/finance.db, and checks them against the
 * backup's checksums and fingerprints. On failure, what it wrote is removed again.
 */
export async function restoreBackup(opts: { file: string; passphrase: string; targetDir: string }): Promise<RestoreResult> {
  const targetDir = path.resolve(opts.targetDir);
  if (existsSync(targetDir)) {
    if (!statSync(targetDir).isDirectory()) throw new Error(`${targetDir} is a file, not a folder.`);
    if (readdirSync(targetDir).length > 0) throw new Error(`${targetDir} isn't empty. Restore into a new, empty folder.`);
  }
  const archive = await readBackupArchive(readFileSync(opts.file), opts.passphrase);
  mkdirSync(targetDir, { recursive: true });
  try {
    const profiles = await unpackAndVerify(archive, targetDir);
    return { createdAt: archive.createdAt, targetDir, profiles };
  } catch (err) {
    await releaseFileHandles();
    rmSync(path.join(targetDir, REGISTRY_PATH), { force: true });
    removeDir(path.join(targetDir, "profiles"));
    throw err;
  }
}

// ---------------------------------------------------------------- pruning

export const KEEP_NEWEST = 30;
export const KEEP_MONTHS = 12;

/**
 * Which backups to delete: keep the 30 newest, plus the newest of each of the last 12 calendar months
 * (this month included). Pure; ignores names that aren't backups.
 */
export function selectBackupsToDelete(names: string[], now: Date, keepNewest = KEEP_NEWEST, keepMonths = KEEP_MONTHS): string[] {
  const backups = names
    .map((name) => ({ name, key: sortKey(name) }))
    .filter((b): b is { name: string; key: string } => b.key !== null)
    .sort((a, b) => b.key.localeCompare(a.key));
  const keep = new Set(backups.slice(0, keepNewest).map((b) => b.name));
  for (let i = 0; i < keepMonths; i++) {
    const month = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const prefix = `${month.getFullYear()}${pad(month.getMonth() + 1)}`;
    const newest = backups.find((b) => b.key.startsWith(prefix));
    if (newest) keep.add(newest.name);
  }
  return backups.filter((b) => !keep.has(b.name)).map((b) => b.name);
}

/** Delete old backups (see selectBackupsToDelete) and temp files left by a crash over a day ago. */
export function pruneBackups(backupDir: string, now = new Date()): { deleted: string[]; failed: string[] } {
  if (!existsSync(backupDir)) return { deleted: [], failed: [] };
  const names = readdirSync(backupDir);
  const stale = names.filter((n) => {
    if (!TEMP_NAME.test(n)) return false;
    try {
      return now.getTime() - statSync(path.join(backupDir, n)).mtimeMs > STALE_MS;
    } catch {
      return false;
    }
  });
  const deleted: string[] = [];
  const failed: string[] = [];
  for (const name of [...selectBackupsToDelete(names, now), ...stale]) {
    try {
      withFileRetry(() => unlinkSync(path.join(backupDir, name)));
      deleted.push(name);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      failed.push(name);
    }
  }
  return { deleted, failed };
}

// ---------------------------------------------------------------- status

const StatusSchema = z.object({
  lastSuccessAt: z.string().nullable().default(null),
  lastFile: z.string().nullable().default(null),
  lastError: z.string().nullable().default(null),
  lastErrorAt: z.string().nullable().default(null),
});
export type BackupStatus = z.infer<typeof StatusSchema>;

const EMPTY_STATUS: BackupStatus = { lastSuccessAt: null, lastFile: null, lastError: null, lastErrorAt: null };

export const backupStatusFile = (root = dataDir()) => path.join(root, "backup-status.json");

/** The last backup's outcome, or all nulls if none has run (or the file can't be read). */
export function readBackupStatus(root = dataDir()): BackupStatus {
  try {
    return StatusSchema.parse(JSON.parse(readFileSync(backupStatusFile(root), "utf8")));
  } catch {
    return { ...EMPTY_STATUS };
  }
}

/** Record the outcome. Never throws: failing to record must not hide the backup's own result. */
function writeBackupStatus(status: BackupStatus, root = dataDir()) {
  try {
    writeFileAtomic(backupStatusFile(root), JSON.stringify(status, null, 2) + "\n");
  } catch (err) {
    console.error("[backup] Couldn't record the backup status:", err);
  }
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 500);

/**
 * Make a backup, record the outcome in DATA_DIR/backup-status.json, then prune old ones. Throws if the
 * backup failed; a pruning problem is recorded and logged but doesn't fail the backup.
 */
export async function backupAndPrune(config: Pick<BackupConfig, "backupDir" | "passphrase">, now = new Date()): Promise<BackupResult & { pruned: string[] }> {
  const started = Date.now();
  // "Now" plus the time taken: the real time in production, consistent with `now` in tests.
  const later = () => new Date(now.getTime() + (Date.now() - started)).toISOString();
  let result: BackupResult;
  try {
    result = await createBackup({ backupDir: config.backupDir, passphrase: config.passphrase, now });
  } catch (err) {
    writeBackupStatus({ ...readBackupStatus(), lastError: errorText(err), lastErrorAt: later() });
    throw err;
  }
  writeBackupStatus({ lastSuccessAt: result.createdAt, lastFile: result.file, lastError: null, lastErrorAt: null });
  let pruned: string[] = [];
  try {
    const { deleted, failed } = pruneBackups(config.backupDir, now);
    pruned = deleted;
    if (failed.length) throw new Error(`couldn't delete ${failed.join(", ")}`);
  } catch (err) {
    const message = `Backed up, but couldn't remove old backups: ${errorText(err)}`;
    console.error(`[backup] ${message}`);
    writeBackupStatus({ ...readBackupStatus(), lastError: message, lastErrorAt: later() });
  }
  return { ...result, pruned };
}
