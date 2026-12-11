/**
 * Passcode sign-in, shared by the proxy, server code and the `npm run passcode` CLI.
 * No Next.js imports here: plain Node, so it is easy to test and safe to load anywhere.
 *
 * DATA_DIR/auth.json holds a scrypt hash of the passcode, a random signing secret and a generation
 * number. A session is an HMAC-signed token "v1.<generation>.<expiresAt>.<signature>". Setting a new
 * passcode bumps the generation, which signs out every device.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { withFileRetry } from "@/profiles/fs-retry";

export const SESSION_COOKIE = "fin_session";
export const MIN_PASSCODE_LENGTH = 8;
/** "Remember this device": 90 days. Otherwise the session ends with the browser, or after 12 hours. */
export const REMEMBER_SECONDS = 90 * 24 * 60 * 60;
export const SHORT_SESSION_SECONDS = 12 * 60 * 60;

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

const AuthFileSchema = z.object({
  version: z.literal(1),
  salt: z.string().min(16),
  hash: z.string().min(32),
  secret: z.string().min(32),
  generation: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type AuthFile = z.infer<typeof AuthFileSchema>;

export const authFilePath = (dataDir: string) => path.join(dataDir, "auth.json");

function scrypt(passcode: string, salt: string): Buffer {
  return scryptSync(passcode.normalize("NFKC"), Buffer.from(salt, "hex"), SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
}

/** Why a passcode can't be used, or null if it's fine. */
export function passcodeProblem(passcode: string): string | null {
  if (passcode.trim().length < MIN_PASSCODE_LENGTH) return `Use at least ${MIN_PASSCODE_LENGTH} characters.`;
  return null;
}

/** A new auth file for this passcode. Pass the previous file to sign out every device it had signed in. */
export function createAuthFile(passcode: string, previous: AuthFile | null, now = new Date()): AuthFile {
  const problem = passcodeProblem(passcode);
  if (problem) throw new Error(problem);
  const salt = randomBytes(16).toString("hex");
  return {
    version: 1,
    salt,
    hash: scrypt(passcode, salt).toString("hex"),
    secret: randomBytes(32).toString("hex"),
    generation: (previous?.generation ?? 0) + 1,
    updatedAt: now.toISOString(),
  };
}

export function verifyPasscode(passcode: string, file: AuthFile): boolean {
  const expected = Buffer.from(file.hash, "hex");
  const actual = scrypt(passcode, file.salt);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

const sign = (payload: string, secret: string) => createHmac("sha256", Buffer.from(secret, "hex")).update(payload).digest("base64url");

export function issueToken(file: AuthFile, maxAgeSeconds: number, nowMs = Date.now()): string {
  const payload = `v1.${file.generation}.${Math.floor(nowMs / 1000) + maxAgeSeconds}`;
  return `${payload}.${sign(payload, file.secret)}`;
}

export function verifyToken(token: string | undefined | null, file: AuthFile, nowMs = Date.now()): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 4 || parts[0] !== "v1") return false;
  const [, gen, exp, sig] = parts;
  if (Number(gen) !== file.generation) return false;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 <= nowMs) return false;
  const expected = Buffer.from(sign(`v1.${gen}.${exp}`, file.secret));
  const actual = Buffer.from(sig);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// ---------------------------------------------------------------- the file on disk

let cache: { file: string; mtimeMs: number; value: AuthFile } | null = null;

/** The auth file, or null when no passcode has been set. Re-read only when the file changes. */
export function readAuthFile(file: string): AuthFile | null {
  if (!existsSync(file)) {
    cache = null;
    return null;
  }
  const mtimeMs = statSync(file).mtimeMs;
  if (cache && cache.file === file && cache.mtimeMs === mtimeMs) return cache.value;
  const value = AuthFileSchema.parse(JSON.parse(readFileSync(file, "utf8")));
  cache = { file, mtimeMs, value };
  return value;
}

/** Atomic write (temp file, then rename), retried while Windows holds the file. */
export function writeAuthFile(file: string, value: AuthFile) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  withFileRetry(() => renameSync(tmp, file));
  cache = null;
}

export function removeAuthFile(file: string) {
  if (existsSync(file)) withFileRetry(() => unlinkSync(file));
  cache = null;
}

// ---------------------------------------------------------------- failed attempts

/** After 5 wrong passcodes in a row, wait 30 s, doubling each time up to 15 min. One user, so one counter. */
export function lockoutSeconds(failures: number): number {
  if (failures < 5) return 0;
  return Math.min(30 * 2 ** (failures - 5), 15 * 60);
}

/** Only same-site paths are allowed after sign-in ("/x", never "//host" or "https://..."). */
export function safeNextPath(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  if (next.startsWith("/sign-in")) return "/";
  return next;
}
