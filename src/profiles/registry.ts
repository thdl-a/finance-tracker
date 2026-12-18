/**
 * Profile registry. Each profile is a separate person with its own SQLite database:
 *
 *   <DATA_DIR>/profiles.json                         registry (names, colors, PINs)
 *   <DATA_DIR>/profiles/<id>/finance.db              the profile's data
 *   <DATA_DIR>/profiles/<id>/restore-points/*.db     full-database restore points
 *   <DATA_DIR>/trash/<id>__<timestamp>/              deleted profiles (restorable until purged)
 *
 * Profiles never share data. Deleting moves the folder to trash; purging removes it for good.
 */
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { sleepSync, withFileRetry } from "./fs-retry";
import { closeConnection, getCachedConnection, type OpenDb } from "@/db/client";
import { dataDir } from "@/db/env";
import { seedProfile } from "@/db/seed-profile";
import { afterFailure, createPin, PinSchema, secondsToWait, verifyPin } from "@/auth/pin";

export const PROFILE_COLORS = ["slate", "blue", "green", "amber", "rose", "violet", "teal"] as const;

/**
 * Reserved for encrypting a profile's database (the PIN below only keeps people out in the app). The plan: a passphrase that derives the libSQL encryption key
 * (scrypt), so the lock also encrypts the profile's database file — a PIN alone protects nothing
 * once someone opens the file directly. Null = unlocked.
 */
const LockSchema = z
  .object({
    kind: z.literal("passphrase"),
    kdf: z.literal("scrypt"),
    salt: z.string(),
    verifier: z.string(),
    encrypted: z.boolean(),
  })
  .nullable();

const ProfileSchema = z.object({
  id: z.string().regex(/^p_[a-z0-9]{10}$/),
  name: z.string().min(1).max(60),
  color: z.enum(PROFILE_COLORS),
  /** For age-based rules (401k/IRA catch-up contributions). Year only, to keep personal data minimal. */
  birthYear: z.number().int().min(1900).max(2100).nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
  lock: LockSchema.default(null),
  /** The profile's 4-digit PIN (src/auth/pin.ts). Every profile but the demo must set one. */
  pin: PinSchema.nullable().default(null),
  /** The made-up demo profile (npm run seed:demo): no PIN needed. */
  demo: z.boolean().default(false),
});
export type Profile = z.infer<typeof ProfileSchema>;

const RegistrySchema = z.object({
  version: z.literal(1),
  profiles: z.array(ProfileSchema),
  lastUsedProfileId: z.string().nullable().default(null),
});
type Registry = z.infer<typeof RegistrySchema>;

export interface DeletedProfile {
  trashId: string;
  profile: Profile;
  deletedAt: string;
}

export class ProfileError extends Error {
  constructor(
    message: string,
    readonly code: "not_found" | "duplicate_name" | "invalid" | "locked",
  ) {
    super(message);
  }
}

// ---------------------------------------------------------------- paths

export const paths = {
  registry: () => path.join(dataDir(), "profiles.json"),
  profileDir: (id: string) => path.join(dataDir(), "profiles", id),
  dbFile: (id: string) => path.join(dataDir(), "profiles", id, "finance.db"),
  restorePointsDir: (id: string) => path.join(dataDir(), "profiles", id, "restore-points"),
  trashDir: () => path.join(dataDir(), "trash"),
};

// ---------------------------------------------------------------- registry I/O

function readRegistry(): Registry {
  const file = paths.registry();
  if (!existsSync(file)) return { version: 1, profiles: [], lastUsedProfileId: null };
  return RegistrySchema.parse(JSON.parse(readFileSync(file, "utf8")));
}

/** Atomic write: temp file + rename, so a crash never leaves a half-written registry. */
function writeRegistry(reg: Registry) {
  mkdirSync(dataDir(), { recursive: true });
  const file = paths.registry();
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(reg, null, 2) + "\n");
  withFileRetry(() => renameSync(tmp, file)); // antivirus or a sync client may hold it for a moment
}

const now = () => new Date().toISOString();
const newId = () => "p_" + randomBytes(8).toString("hex").slice(0, 10);

function assertName(reg: Registry, name: string, exceptId?: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60) throw new ProfileError("Profile name must be 1–60 characters.", "invalid");
  if (reg.profiles.some((p) => p.id !== exceptId && p.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new ProfileError(`A profile named "${trimmed}" already exists.`, "duplicate_name");
  }
  return trimmed;
}

// ---------------------------------------------------------------- queries

export function listProfiles(): Profile[] {
  return readRegistry().profiles;
}

export function getProfile(id: string): Profile {
  const p = readRegistry().profiles.find((x) => x.id === id);
  if (!p) throw new ProfileError("Profile not found.", "not_found");
  return p;
}

export function findProfile(id: string | undefined | null): Profile | undefined {
  if (!id) return undefined;
  return readRegistry().profiles.find((x) => x.id === id);
}

export function lastUsedProfileId(): string | null {
  const reg = readRegistry();
  return reg.profiles.some((p) => p.id === reg.lastUsedProfileId) ? reg.lastUsedProfileId : (reg.profiles[0]?.id ?? null);
}

export function setLastUsedProfile(id: string) {
  const reg = readRegistry();
  if (!reg.profiles.some((p) => p.id === id)) throw new ProfileError("Profile not found.", "not_found");
  if (reg.lastUsedProfileId !== id) writeRegistry({ ...reg, lastUsedProfileId: id });
}

const seeded = new WeakSet<OpenDb>();

/**
 * Open a profile's database: migrate if needed, and refresh reference data (IRS limits, card catalog)
 * once per connection so catalog updates reach existing profiles.
 */
export async function openProfileDb(id: string): Promise<OpenDb> {
  const p = getProfile(id);
  if (p.lock?.encrypted) throw new ProfileError("This profile is locked.", "locked");
  const open = await getCachedConnection(id, paths.dbFile(id));
  if (!seeded.has(open)) {
    seeded.add(open);
    try {
      await seedProfile(open.db);
    } catch (err) {
      seeded.delete(open);
      throw err;
    }
  }
  return open;
}

// ---------------------------------------------------------------- mutations

function checkBirthYear(y: number | null | undefined): number | null {
  if (y == null) return null;
  const max = new Date().getUTCFullYear();
  if (!Number.isInteger(y) || y < 1900 || y > max) throw new ProfileError(`Birth year must be between 1900 and ${max}.`, "invalid");
  return y;
}

export async function createProfile(input: { name: string; color?: Profile["color"]; birthYear?: number | null; demo?: boolean }): Promise<Profile> {
  const reg = readRegistry();
  const name = assertName(reg, input.name);
  let id = newId();
  while (reg.profiles.some((p) => p.id === id)) id = newId();
  const profile: Profile = {
    id,
    name,
    color: input.color ?? PROFILE_COLORS[reg.profiles.length % PROFILE_COLORS.length],
    birthYear: checkBirthYear(input.birthYear),
    createdAt: now(),
    updatedAt: now(),
    lock: null,
    pin: null,
    demo: input.demo ?? false,
  };
  mkdirSync(paths.profileDir(id), { recursive: true });
  // Register first so openProfileDb can find it; roll back if the database can't be created.
  writeRegistry({ ...reg, profiles: [...reg.profiles, profile], lastUsedProfileId: reg.lastUsedProfileId ?? id });
  try {
    await openProfileDb(id); // creates, migrates and seeds the database
  } catch (err) {
    await closeConnection(id);
    const latest = readRegistry();
    writeRegistry({ ...latest, profiles: latest.profiles.filter((p) => p.id !== id) });
    rmSync(paths.profileDir(id), { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
    throw err;
  }
  return profile;
}

export function updateProfile(id: string, patch: { name?: string; color?: Profile["color"]; birthYear?: number | null }): Profile {
  const reg = readRegistry();
  const idx = reg.profiles.findIndex((p) => p.id === id);
  if (idx < 0) throw new ProfileError("Profile not found.", "not_found");
  const cur = reg.profiles[idx];
  const next: Profile = {
    ...cur,
    name: patch.name !== undefined ? assertName(reg, patch.name, id) : cur.name,
    color: patch.color ?? cur.color,
    birthYear: patch.birthYear !== undefined ? checkBirthYear(patch.birthYear) : cur.birthYear,
    updatedAt: now(),
  };
  const profiles = [...reg.profiles];
  profiles[idx] = next;
  writeRegistry({ ...reg, profiles });
  return next;
}

// ---------------------------------------------------------------- PINs

function patchProfile(id: string, change: (p: Profile) => Profile): Profile {
  const reg = readRegistry();
  const idx = reg.profiles.findIndex((p) => p.id === id);
  if (idx < 0) throw new ProfileError("Profile not found.", "not_found");
  const profiles = [...reg.profiles];
  profiles[idx] = change(profiles[idx]);
  writeRegistry({ ...reg, profiles });
  return profiles[idx];
}

/** Does opening this profile need a PIN? Every profile does, except the demo. */
export const needsPin = (p: Pick<Profile, "demo">) => !p.demo;

/** Set or change a profile's PIN. Every browser that had it open has to enter the new one. */
export function setProfilePin(id: string, pin: string): Profile {
  try {
    return patchProfile(id, (p) => ({ ...p, pin: createPin(pin, p.pin), updatedAt: now() }));
  } catch (err) {
    if (err instanceof ProfileError) throw err;
    throw new ProfileError((err as Error).message, "invalid");
  }
}

/** Forget a profile's PIN (from the computer that runs the app): the next person to open it chooses a new one. */
export function resetProfilePin(id: string): Profile {
  return patchProfile(id, (p) => ({ ...p, pin: null, updatedAt: now() }));
}

export type PinCheck = { ok: true } | { ok: false; waitSeconds: number };

/**
 * Check a PIN, counting wrong ones: after 3 in a row the next try waits (src/auth/pin.ts). While
 * waiting, nothing is checked, so the wait can't be skipped by guessing faster.
 */
export function checkProfilePin(id: string, pin: string, nowMs = Date.now()): PinCheck {
  const p = getProfile(id);
  if (!p.pin) return { ok: false, waitSeconds: 0 };
  const wait = secondsToWait(p.pin, nowMs);
  if (wait > 0) return { ok: false, waitSeconds: wait };
  if (verifyPin(pin, p.pin)) {
    if (p.pin.failures > 0 || p.pin.waitUntil) patchProfile(id, (x) => ({ ...x, pin: { ...x.pin!, failures: 0, waitUntil: null } }));
    return { ok: true };
  }
  const next = patchProfile(id, (x) => ({ ...x, pin: afterFailure(x.pin!, nowMs) }));
  return { ok: false, waitSeconds: secondsToWait(next.pin!, nowMs) };
}

/**
 * Check the PIN of a deleted profile (to bring it back or erase it), counting wrong ones in its trash
 * entry, so the wait carries on from before it was deleted and survives a restart. No PIN: ok.
 */
export function checkTrashPin(trashId: string, pin: string, nowMs = Date.now()): PinCheck {
  const entry = listDeletedProfiles().find((d) => d.trashId === trashId);
  if (!entry) throw new ProfileError("Deleted profile not found.", "not_found");
  const rec = entry.profile.pin;
  if (!rec || entry.profile.demo) return { ok: true };
  const wait = secondsToWait(rec, nowMs);
  if (wait > 0) return { ok: false, waitSeconds: wait };
  const ok = verifyPin(pin, rec);
  const next = ok ? { ...rec, failures: 0, waitUntil: null } : afterFailure(rec, nowMs);
  const file = path.join(paths.trashDir(), trashId, "profile.json");
  writeFileSync(file, JSON.stringify({ profile: { ...entry.profile, pin: next }, deletedAt: entry.deletedAt }, null, 2));
  return ok ? { ok: true } : { ok: false, waitSeconds: secondsToWait(next, nowMs) };
}

/** Copy a profile (all data, no restore points) under a new name — handy for what-if scenarios. */
export async function duplicateProfile(id: string, name: string): Promise<Profile> {
  const source = getProfile(id);
  const reg = readRegistry();
  const cleanName = assertName(reg, name);
  const { client } = await openProfileDb(id);
  let newIdValue = newId();
  while (reg.profiles.some((p) => p.id === newIdValue)) newIdValue = newId();
  mkdirSync(paths.profileDir(newIdValue), { recursive: true });
  // VACUUM INTO makes a consistent copy even while the source is open.
  await client.execute({ sql: "VACUUM INTO ?", args: [paths.dbFile(newIdValue)] });
  // The copy keeps the PIN (whoever made it could open the original), without its wrong tries. A copy
  // of the demo isn't the demo: it may get real figures, so it needs a PIN of its own.
  const pin = source.pin ? { ...source.pin, failures: 0, waitUntil: null } : null;
  const profile: Profile = { ...source, id: newIdValue, name: cleanName, createdAt: now(), updatedAt: now(), lock: null, pin, demo: false };
  writeRegistry({ ...reg, profiles: [...reg.profiles, profile] });
  return profile;
}

/** Soft delete: close the database and move the profile folder to trash. */
export async function deleteProfile(id: string): Promise<DeletedProfile> {
  const reg = readRegistry();
  const profile = reg.profiles.find((p) => p.id === id);
  if (!profile) throw new ProfileError("Profile not found.", "not_found");
  await closeConnection(id);
  const deletedAt = now();
  const trashId = `${id}__${deletedAt.replace(/[:.]/g, "-")}`;
  const dest = path.join(paths.trashDir(), trashId);
  mkdirSync(paths.trashDir(), { recursive: true });
  if (existsSync(paths.profileDir(id))) moveDir(paths.profileDir(id), dest);
  else mkdirSync(dest, { recursive: true });
  writeFileSync(path.join(dest, "profile.json"), JSON.stringify({ profile, deletedAt }, null, 2));
  const remaining = reg.profiles.filter((p) => p.id !== id);
  writeRegistry({
    ...reg,
    profiles: remaining,
    lastUsedProfileId: reg.lastUsedProfileId === id ? (remaining[0]?.id ?? null) : reg.lastUsedProfileId,
  });
  return { trashId, profile, deletedAt };
}

export function listDeletedProfiles(): DeletedProfile[] {
  const dir = paths.trashDir();
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(path.join(dir, name, "profile.json")))
    .map((trashId) => {
      const meta = JSON.parse(readFileSync(path.join(dir, trashId, "profile.json"), "utf8"));
      return { trashId, profile: ProfileSchema.parse(meta.profile), deletedAt: String(meta.deletedAt) };
    })
    .sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

/** Bring a deleted profile back. If its name is taken now, " (restored)" is appended. */
export function restoreDeletedProfile(trashId: string): Profile {
  const entry = listDeletedProfiles().find((d) => d.trashId === trashId);
  if (!entry) throw new ProfileError("Deleted profile not found.", "not_found");
  const reg = readRegistry();
  let id = entry.profile.id;
  while (reg.profiles.some((p) => p.id === id) || existsSync(paths.profileDir(id))) id = newId();
  let name = entry.profile.name;
  if (reg.profiles.some((p) => p.name.toLowerCase() === name.toLowerCase())) name = `${name} (restored)`.slice(0, 60);
  const src = path.join(paths.trashDir(), trashId);
  rmSync(path.join(src, "profile.json"));
  mkdirSync(path.dirname(paths.profileDir(id)), { recursive: true });
  moveDir(src, paths.profileDir(id));
  const profile: Profile = { ...entry.profile, id, name, updatedAt: now() };
  writeRegistry({ ...reg, profiles: [...reg.profiles, profile] });
  return profile;
}

/** Permanently delete a trashed profile. */
export function purgeDeletedProfile(trashId: string) {
  if (!/^p_[a-z0-9]{10}__[\w-]+$/.test(trashId)) throw new ProfileError("Invalid id.", "invalid");
  const dir = path.join(paths.trashDir(), trashId);
  if (!existsSync(dir)) throw new ProfileError("Deleted profile not found.", "not_found");
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}

/**
 * Move a folder. Windows can keep a just-closed SQLite file locked for a moment (and antivirus or
 * sync clients may briefly hold it), so retry; rename() also fails across volumes, so fall back to
 * copy + delete.
 */
function moveDir(src: string, dest: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && attempt < 20) {
        sleepSync(100);
        continue;
      }
      break;
    }
  }
  cpSync(src, dest, { recursive: true });
  rmSync(src, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
