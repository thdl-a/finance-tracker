import { existsSync } from "node:fs";
import path from "node:path";

/** Load .env.local / .env for CLI scripts (Next.js loads these itself). */
export function loadEnvForScripts() {
  for (const f of [".env.local", ".env"]) {
    if (existsSync(f)) process.loadEnvFile(f);
  }
}

/**
 * Root folder for all personal data: the profile registry, one folder per profile, and trash.
 * Point DATA_DIR at a cloud-synced folder (OneDrive, iCloud Drive, Dropbox) to share between machines.
 */
export function dataDir(): string {
  return path.resolve(process.env.DATA_DIR || "data");
}

/** Folder with the SQL migrations (resolved from the project root). */
export function migrationsDir(): string {
  return path.resolve(process.env.MIGRATIONS_DIR || "drizzle");
}
