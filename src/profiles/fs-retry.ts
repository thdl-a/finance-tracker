/**
 * Windows can keep a just-closed SQLite file locked briefly (antivirus and sync clients may too).
 * Retry file operations that hit EPERM/EBUSY/EACCES for up to ~2 seconds.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export function sleepSync(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function withFileRetry<T>(fn: () => T, attempts = 20, delayMs = 100): T {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (i >= attempts || !(code === "EPERM" || code === "EBUSY" || code === "EACCES")) throw err;
      sleepSync(delayMs);
    }
  }
}

/** Write a small file atomically: a temp file beside it, then rename, so a crash never leaves half a file. */
export function writeFileAtomic(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, text);
    withFileRetry(() => renameSync(tmp, file));
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}
