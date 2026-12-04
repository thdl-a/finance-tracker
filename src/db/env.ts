import { existsSync } from "node:fs";

/** Load .env.local / .env for CLI scripts (Next.js loads these itself). */
export function loadEnvForScripts() {
  for (const f of [".env.local", ".env"]) {
    if (existsSync(f)) process.loadEnvFile(f);
  }
}

export function databaseUrl(): string {
  return process.env.DATABASE_URL || "file:./data/finance.db";
}
