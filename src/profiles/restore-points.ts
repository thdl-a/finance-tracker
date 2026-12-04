/**
 * Restore points: full copies of a profile's database (SQLite `VACUUM INTO`, consistent while open).
 * Restoring first saves a restore point of the current state, so a restore can itself be undone.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { withFileRetry } from "./fs-retry";
import { closeConnection, setBeforeMigrateHook, type OpenDb } from "@/db/client";
import { getProfile, openProfileDb, paths, ProfileError } from "./registry";

export type RestorePointKind = "manual" | "auto";

export interface RestorePoint {
  id: string; // file name without .db
  profileId: string;
  label: string;
  kind: RestorePointKind;
  createdAt: string;
  sizeBytes: number;
}

/** Keep at most this many automatic restore points per profile (manual ones are kept until deleted). */
export const AUTO_RETENTION = 20;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "restore-point";

// File name: <ISO timestamp, filesystem-safe>__<kind>__<label-slug>.db  (sorts chronologically)
function parseName(profileId: string, file: string, dir: string): RestorePoint | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z)__(manual|auto)__(.+)\.db$/.exec(file);
  if (!m) return null;
  const [, ts, kind, label] = m;
  const createdAt = ts.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/, "T$1:$2:$3.$4Z");
  return {
    id: file.slice(0, -3),
    profileId,
    label: label.replace(/-/g, " "),
    kind: kind as RestorePointKind,
    createdAt,
    sizeBytes: statSync(path.join(dir, file)).size,
  };
}

export function listRestorePoints(profileId: string): RestorePoint[] {
  getProfile(profileId);
  const dir = paths.restorePointsDir(profileId);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => parseName(profileId, f, dir))
    .filter((x): x is RestorePoint => x !== null)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

async function snapshotTo(open: OpenDb, profileId: string, label: string, kind: RestorePointKind): Promise<RestorePoint> {
  const dir = paths.restorePointsDir(profileId);
  mkdirSync(dir, { recursive: true });
  let stamp = new Date();
  let file: string;
  // Avoid collisions when two restore points are made in the same millisecond.
  do {
    file = `${stamp.toISOString().replace(/[:.]/g, "-")}__${kind}__${slug(label)}.db`;
    stamp = new Date(stamp.getTime() + 1);
  } while (existsSync(path.join(dir, file)));
  await open.client.execute({ sql: "VACUUM INTO ?", args: [path.join(dir, file)] });
  if (kind === "auto") pruneAuto(profileId);
  return parseName(profileId, file, dir)!;
}

export async function createRestorePoint(profileId: string, label: string, kind: RestorePointKind = "manual") {
  const open = await openProfileDb(profileId);
  return snapshotTo(open, profileId, label, kind);
}

function pruneAuto(profileId: string) {
  const autos = listRestorePoints(profileId).filter((r) => r.kind === "auto");
  for (const r of autos.slice(AUTO_RETENTION)) rmSync(path.join(paths.restorePointsDir(profileId), `${r.id}.db`), { force: true });
}

export function deleteRestorePoint(profileId: string, restorePointId: string) {
  const rp = listRestorePoints(profileId).find((r) => r.id === restorePointId);
  if (!rp) throw new ProfileError("Restore point not found.", "not_found");
  rmSync(path.join(paths.restorePointsDir(profileId), `${rp.id}.db`), { force: true });
}

/** Replace the profile's database with a restore point. Returns the auto restore point of the prior state. */
export async function restoreFromPoint(profileId: string, restorePointId: string): Promise<RestorePoint> {
  const rp = listRestorePoints(profileId).find((r) => r.id === restorePointId);
  if (!rp) throw new ProfileError("Restore point not found.", "not_found");
  const before = await createRestorePoint(profileId, `before restoring ${rp.label}`, "auto");
  await closeConnection(profileId);
  const dbFile = paths.dbFile(profileId);
  for (const suffix of ["-wal", "-shm", "-journal"]) withFileRetry(() => rmSync(dbFile + suffix, { force: true }));
  withFileRetry(() => copyFileSync(path.join(paths.restorePointsDir(profileId), `${rp.id}.db`), dbFile));
  await openProfileDb(profileId); // reopen (and migrate if the restore point predates a schema change)
  return before;
}

/** Take a restore point automatically before applying schema migrations to an existing profile. */
setBeforeMigrateHook(async (profileId, open) => {
  await snapshotTo(open, profileId, "before app update", "auto");
});
