/**
 * Passphrase encryption for backup files. Plain Node, no Next.js imports.
 *
 * File format (all of it is needed to read the file back):
 *
 *   "FINBK1\n"                    7 bytes, magic and format version
 *   <header JSON>"\n"             one line of UTF-8 JSON, see BackupHeader (at most 4 KB)
 *   <ciphertext>                  AES-256-GCM of the payload
 *   <tag>                         16-byte GCM authentication tag
 *
 * The key comes from scrypt(passphrase, salt). scrypt gives 64 bytes: the first 32 are the AES key,
 * the last 32 make `keyCheck` (an HMAC of a fixed text), so a wrong passphrase can be told apart from
 * a damaged file. The magic and the header line, byte for byte, are the GCM additional data: changing
 * any byte of the header, the ciphertext or the tag makes decryption fail.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { z } from "zod";

export const MAGIC = Buffer.from("FINBK1\n", "latin1");
const MAX_HEADER_BYTES = 4096;
const TAG_BYTES = 16;
const IV_BYTES = 12;
const SALT_BYTES = 16;
const KEY_CHECK_TEXT = "finance-backup key check v1";

/** 2^15 × 8 × 128 bytes = 32 MiB of memory, roughly 0.1 s per derivation. */
export const DEFAULT_KDF = { N: 2 ** 15, r: 8, p: 1 } as const;

/** Backups are only as strong as the passphrase, and they end up in a cloud drive. */
export const MIN_PASSPHRASE_LENGTH = 12;

const HeaderSchema = z.object({
  version: z.literal(1),
  cipher: z.literal("aes-256-gcm"),
  // Bounds stop a crafted file from asking for an absurd amount of memory or time.
  kdf: z
    .object({
      name: z.literal("scrypt"),
      N: z.number().int().min(2 ** 14).max(2 ** 20).refine((n) => (n & (n - 1)) === 0, "N must be a power of 2"),
      r: z.number().int().min(1).max(32),
      p: z.number().int().min(1).max(4),
    })
    .refine((k) => 128 * k.N * k.r <= 256 * 1024 * 1024, "scrypt settings need too much memory"),
  salt: z.string().regex(/^[0-9a-f]{32}$/),
  iv: z.string().regex(/^[0-9a-f]{24}$/),
  keyCheck: z.string().regex(/^[0-9a-f]{64}$/),
  createdAt: z.string(),
});
export type BackupHeader = z.infer<typeof HeaderSchema>;

export class BackupCryptoError extends Error {
  constructor(
    message: string,
    readonly code: "not_a_backup" | "wrong_passphrase" | "damaged" | "bad_passphrase",
  ) {
    super(message);
    this.name = "BackupCryptoError";
  }
}

/** Why a passphrase can't be used to make backups, or null if it's fine. */
export function passphraseProblem(passphrase: string): string | null {
  if (passphrase.trim().length < MIN_PASSPHRASE_LENGTH) return `The backup passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters.`;
  return null;
}

function deriveKeys(passphrase: string, salt: Buffer, kdf: { N: number; r: number; p: number }): Promise<{ key: Buffer; keyCheck: Buffer }> {
  const options: ScryptOptions = { N: kdf.N, r: kdf.r, p: kdf.p, maxmem: 128 * kdf.N * kdf.r * kdf.p + 32 * 1024 * 1024 };
  return new Promise((resolve, reject) => {
    // Async, so a nightly backup doesn't block the server while the key is derived.
    scryptCb(passphrase.normalize("NFKC"), salt, 64, options, (err, out) => {
      if (err) return reject(err);
      resolve({ key: out.subarray(0, 32), keyCheck: createHmac("sha256", out.subarray(32)).update(KEY_CHECK_TEXT).digest() });
    });
  });
}

/** Encrypt `plain` into a complete backup file. */
export async function encryptBackup(plain: Buffer, passphrase: string, now = new Date(), kdf: { N: number; r: number; p: number } = DEFAULT_KDF): Promise<Buffer> {
  const problem = passphraseProblem(passphrase);
  if (problem) throw new BackupCryptoError(problem, "bad_passphrase");
  const salt = randomBytes(SALT_BYTES);
  const iv = randomBytes(IV_BYTES);
  const { key, keyCheck } = await deriveKeys(passphrase, salt, kdf);
  const header: BackupHeader = {
    version: 1,
    cipher: "aes-256-gcm",
    kdf: { name: "scrypt", N: kdf.N, r: kdf.r, p: kdf.p },
    salt: salt.toString("hex"),
    iv: iv.toString("hex"),
    keyCheck: keyCheck.toString("hex"),
    createdAt: now.toISOString(),
  };
  const headerLine = Buffer.from(JSON.stringify(HeaderSchema.parse(header)) + "\n", "utf8");
  const aad = Buffer.concat([MAGIC, headerLine]);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([aad, body, cipher.getAuthTag()]);
}

/** Read the header without decrypting (no passphrase needed). Throws if the file isn't a backup. */
export function readBackupHeader(file: Buffer): { header: BackupHeader; aadLength: number } {
  if (file.length < MAGIC.length || !file.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new BackupCryptoError("This isn't a finance backup file (or it was made by a newer version of the app).", "not_a_backup");
  }
  const end = file.indexOf(0x0a, MAGIC.length);
  if (end < 0 || end - MAGIC.length > MAX_HEADER_BYTES) throw new BackupCryptoError("The backup file is damaged: its header can't be read.", "damaged");
  let header: BackupHeader;
  try {
    header = HeaderSchema.parse(JSON.parse(file.subarray(MAGIC.length, end).toString("utf8")));
  } catch {
    throw new BackupCryptoError("The backup file is damaged: its header can't be read.", "damaged");
  }
  if (file.length < end + 1 + TAG_BYTES) throw new BackupCryptoError("The backup file is damaged: it is cut short.", "damaged");
  return { header, aadLength: end + 1 };
}

/** Decrypt a backup file. Throws BackupCryptoError for a wrong passphrase or any change to the file. */
export async function decryptBackup(file: Buffer, passphrase: string): Promise<{ plain: Buffer; header: BackupHeader }> {
  const { header, aadLength } = readBackupHeader(file);
  const { key, keyCheck } = await deriveKeys(passphrase, Buffer.from(header.salt, "hex"), header.kdf);
  const expected = Buffer.from(header.keyCheck, "hex");
  if (!timingSafeEqual(keyCheck, expected)) {
    // A changed salt or scrypt setting in the header looks the same: either way it can't be read.
    throw new BackupCryptoError("Wrong passphrase: this backup can't be read with it (or its header was changed).", "wrong_passphrase");
  }
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(header.iv, "hex"));
  decipher.setAAD(file.subarray(0, aadLength));
  decipher.setAuthTag(file.subarray(file.length - TAG_BYTES));
  try {
    const plain = Buffer.concat([decipher.update(file.subarray(aadLength, file.length - TAG_BYTES)), decipher.final()]);
    return { plain, header };
  } catch {
    throw new BackupCryptoError("The backup file is damaged or was changed after it was made: it can't be trusted.", "damaged");
  }
}
