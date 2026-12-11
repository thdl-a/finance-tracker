/**
 * Where a profile's SimpleFIN Access URL lives: DATA_DIR/profiles/<id>/simplefin.json, readable by
 * the owner only (mode 0600 on macOS/Linux; Windows ignores the mode, and the data folder's own
 * permissions apply there).
 *
 * The Access URL contains a username and password that read every linked bank account, so it is
 * NEVER stored in the database: databases get copied (Duplicate profile, restore points, the deploy
 * script's backups), this file does not. Deleting a profile moves its folder, this file included, to the trash, so a
 * restored profile keeps its connection; purging the trash deletes it.
 *
 * Messages thrown from here never include the file's contents.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { dataDir } from "@/db/env";
import { withFileRetry } from "@/profiles/fs-retry";
import { parseAccessUrl } from "./client";

export interface SimplefinCredentials {
  /** `https://user:pass@host/path`. Secret. */
  accessUrl: string;
  /** ISO timestamp of the claim. */
  claimedAt: string;
}

const CredentialsSchema = z.object({ accessUrl: z.string().min(1), claimedAt: z.string().min(1) });

/** Same format the profile registry uses. Checked so an id can never point outside the profiles folder. */
const PROFILE_ID = /^p_[a-z0-9]{10}$/;

export function simplefinCredentialsPath(profileId: string): string {
  if (!PROFILE_ID.test(profileId)) throw new Error("Invalid profile id.");
  return path.join(dataDir(), "profiles", profileId, "simplefin.json");
}

/** The saved credentials, or null when this profile isn't connected. */
export function readSimplefinCredentials(profileId: string): SimplefinCredentials | null {
  const file = simplefinCredentialsPath(profileId);
  if (!existsSync(file)) return null;
  let text: string;
  try {
    text = withFileRetry(() => readFileSync(file, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null; // removed in the meantime
    throw err;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // JSON.parse's own message quotes the text, which here is a secret.
    throw new Error("The saved SimpleFIN connection file is damaged. Disconnect and connect again.");
  }
  const parsed = CredentialsSchema.safeParse(json);
  if (!parsed.success) throw new Error("The saved SimpleFIN connection file is damaged. Disconnect and connect again.");
  return { accessUrl: parsed.data.accessUrl, claimedAt: parsed.data.claimedAt };
}

/** Save (or replace) the credentials. Atomic: a crash never leaves a half-written file. */
export function writeSimplefinCredentials(profileId: string, creds: SimplefinCredentials): void {
  const file = simplefinCredentialsPath(profileId);
  parseAccessUrl(creds.accessUrl); // refuse to save something unusable (its errors are redacted)
  const value = CredentialsSchema.parse({ accessUrl: creds.accessUrl.trim(), claimedAt: creds.claimedAt });
  mkdirSync(path.dirname(file), { recursive: true });
  // A random suffix, so two writes in one process never share a temp file.
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    withFileRetry(() => renameSync(tmp, file));
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Forget the credentials. Returns whether there was a file to remove. */
export function removeSimplefinCredentials(profileId: string): boolean {
  const file = simplefinCredentialsPath(profileId);
  if (!existsSync(file)) return false;
  try {
    withFileRetry(() => unlinkSync(file));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw err;
  }
  return true;
}
