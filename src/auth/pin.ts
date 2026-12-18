/**
 * Profile PINs: a 4-digit PIN per profile, so people sharing the app can't open each other's profile.
 * Plain Node (no Next.js imports), shared by the proxy, server code and the profile CLI.
 *
 * The PIN's scrypt hash, a random signing secret and a generation number live with the profile in
 * profiles.json. Unlocking sets a cookie "v1.<profileId>.<generation>.<expiresAt>.<signature>" that
 * lasts 5 minutes from the last request (the proxy moves it on), so a profile left alone locks itself.
 * Changing or resetting the PIN bumps the generation, which locks it everywhere.
 *
 * This keeps people out of a profile in the app. It doesn't encrypt the profile's data on disk.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";

export const UNLOCK_COOKIE = "fin_unlock";
/** A profile locks after this long without use. */
export const IDLE_SECONDS = 5 * 60;
export const PIN_LENGTH = 4;
/** A browser-session cookie: the 5 minutes are inside the signed value, moved on by each request. */
export const UNLOCK_COOKIE_OPTIONS = { httpOnly: true, sameSite: "lax", path: "/" } as const;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 } as const;

export const PinSchema = z.object({
  salt: z.string().min(16),
  hash: z.string().min(32),
  secret: z.string().min(32),
  generation: z.number().int().nonnegative(),
  updatedAt: z.string(),
  /** Wrong PINs in a row, and when the next try is allowed (ISO), after too many. */
  failures: z.number().int().nonnegative().default(0),
  waitUntil: z.string().nullable().default(null),
});
export type ProfilePin = z.infer<typeof PinSchema>;

/** Why a PIN can't be used, or null if it's fine. */
export function pinProblem(pin: string): string | null {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin) ? null : `Use ${PIN_LENGTH} digits.`;
}

const scrypt = (pin: string, salt: string) => scryptSync(pin, Buffer.from(salt, "hex"), SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });

/** A new PIN record. Pass the old one to lock every browser that had the profile open. */
export function createPin(pin: string, previous: ProfilePin | null, now = new Date()): ProfilePin {
  const problem = pinProblem(pin);
  if (problem) throw new Error(problem);
  const salt = randomBytes(16).toString("hex");
  return {
    salt,
    hash: scrypt(pin, salt).toString("hex"),
    secret: randomBytes(32).toString("hex"),
    generation: (previous?.generation ?? 0) + 1,
    updatedAt: now.toISOString(),
    failures: 0,
    waitUntil: null,
  };
}

export function verifyPin(pin: string, rec: ProfilePin): boolean {
  if (pinProblem(pin)) return false;
  const expected = Buffer.from(rec.hash, "hex");
  const actual = scrypt(pin, rec.salt);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * The wait after `failures` wrong PINs in a row: none for the first 2, then 30 seconds, doubling each
 * time up to an hour. With 10,000 possible PINs, guessing one would take years.
 */
export function pinWaitSeconds(failures: number): number {
  if (failures < 3) return 0;
  return Math.min(30 * 2 ** (failures - 3), 60 * 60);
}

/** Seconds until the next try is allowed (0 = now). */
export function secondsToWait(rec: ProfilePin, nowMs = Date.now()): number {
  if (!rec.waitUntil) return 0;
  return Math.max(0, Math.ceil((Date.parse(rec.waitUntil) - nowMs) / 1000));
}

/** The record after a wrong PIN: one more failure, and the wait that goes with it. */
export function afterFailure(rec: ProfilePin, nowMs = Date.now()): ProfilePin {
  const failures = rec.failures + 1;
  const wait = pinWaitSeconds(failures);
  return { ...rec, failures, waitUntil: wait > 0 ? new Date(nowMs + wait * 1000).toISOString() : null };
}

const sign = (payload: string, secret: string) => createHmac("sha256", Buffer.from(secret, "hex")).update(payload).digest("base64url");

/** The unlock cookie's value for this profile, good for IDLE_SECONDS. */
export function issueUnlock(profileId: string, rec: ProfilePin, nowMs = Date.now()): string {
  const payload = `v1.${profileId}.${rec.generation}.${Math.floor(nowMs / 1000) + IDLE_SECONDS}`;
  return `${payload}.${sign(payload, rec.secret)}`;
}

/** Whether the cookie unlocks this profile now. */
export function verifyUnlock(token: string | undefined | null, profileId: string, rec: ProfilePin, nowMs = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return false;
  const [, id, gen, exp, sig] = parts;
  if (id !== profileId || Number(gen) !== rec.generation) return false;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 <= nowMs) return false;
  const expected = Buffer.from(sign(`v1.${id}.${gen}.${exp}`, rec.secret));
  const actual = Buffer.from(sig);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** The profile id a cookie is for, unchecked (to look up which PIN to check it against). */
export const unlockProfileId = (token: string | undefined | null) => (token?.startsWith("v1.") ? token.split(".")[1] : undefined);

// ---------------------------------------------------------------- read straight from profiles.json

const PinsFile = z.object({ profiles: z.array(z.object({ id: z.string(), pin: PinSchema.nullable().optional() }).passthrough()) }).passthrough();
let cache: { file: string; mtimeMs: number; pins: Map<string, ProfilePin | null> } | null = null;

/**
 * A profile's PIN record from DATA_DIR/profiles.json, for the proxy (which shouldn't load the
 * database code). Re-read only when the file changes. undefined: no such profile.
 */
export function readPinOf(dataDir: string, profileId: string): ProfilePin | null | undefined {
  const file = path.join(dataDir, "profiles.json");
  if (!existsSync(file)) return undefined;
  const mtimeMs = statSync(file).mtimeMs;
  if (!cache || cache.file !== file || cache.mtimeMs !== mtimeMs) {
    const parsed = PinsFile.parse(JSON.parse(readFileSync(file, "utf8")));
    cache = { file, mtimeMs, pins: new Map(parsed.profiles.map((p) => [p.id, p.pin ?? null])) };
  }
  return cache.pins.get(profileId);
}
