/**
 * Windows can keep a just-closed SQLite file locked briefly (antivirus and sync clients may too).
 * Retry file operations that hit EPERM/EBUSY/EACCES for up to ~2 seconds.
 */
import { releaseFileHandles } from "@/db/client";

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
      releaseFileHandles();
      sleepSync(delayMs);
    }
  }
}
