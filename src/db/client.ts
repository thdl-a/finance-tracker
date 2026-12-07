/**
 * Database connections. Each profile has its own SQLite file; connections are cached per profile
 * and migrations run automatically the first time a profile is opened in a process.
 */
import v8 from "node:v8";
import vm from "node:vm";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import * as schema from "./schema";
import { migrationsDir } from "./env";

export type DB = LibSQLDatabase<typeof schema>;

export interface OpenDb {
  db: DB;
  client: Client;
  file: string;
}

export function fileUrl(file: string): string {
  // libSQL wants forward slashes, also on Windows.
  return "file:" + file.split(path.sep).join("/");
}

export function openDbFile(file: string, encryptionKey?: string): OpenDb {
  const client = createClient({ url: fileUrl(file), encryptionKey: encryptionKey || undefined });
  return { db: drizzle(client, { schema }), client, file };
}

/** Number of migrations in the journal that this database hasn't applied yet. */
export async function pendingMigrationCount(client: Client): Promise<number> {
  const journalPath = path.join(migrationsDir(), "meta", "_journal.json");
  if (!existsSync(journalPath)) return 0;
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: unknown[] };
  const exists = await client.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'",
  );
  if (exists.rows.length === 0) return journal.entries.length;
  const applied = await client.execute("SELECT COUNT(*) AS n FROM __drizzle_migrations");
  return journal.entries.length - Number(applied.rows[0].n);
}

/**
 * Apply pending migrations with foreign keys off. Migrations that rebuild a table (DROP + RENAME) run in
 * a transaction, where SQLite ignores `PRAGMA foreign_keys`, so with keys on, dropping `credit_cards`
 * would cascade-delete its promotions. Afterwards keys go back on and any broken reference fails loudly.
 */
export async function migrateDb(open: OpenDb): Promise<void> {
  await open.client.execute("PRAGMA foreign_keys = OFF");
  try {
    await migrate(open.db, { migrationsFolder: migrationsDir() });
    const broken = await open.client.execute("PRAGMA foreign_key_check");
    if (broken.rows.length > 0) throw new Error(`Migration left ${broken.rows.length} broken reference(s), first in table ${String(broken.rows[0].table)}`);
  } finally {
    await open.client.execute("PRAGMA foreign_keys = ON");
  }
}

// ---------------------------------------------------------------- per-profile cache

const cache = globalThis as unknown as { __financeDbs?: Map<string, Promise<OpenDb>> };
const conns = (cache.__financeDbs ??= new Map());

export type BeforeMigrateHook = (profileId: string, open: OpenDb) => Promise<void>;
let beforeMigrate: BeforeMigrateHook | undefined;
/** Registered by the profiles module so it can take a restore point before schema upgrades. */
export function setBeforeMigrateHook(hook: BeforeMigrateHook) {
  beforeMigrate = hook;
}

export function getCachedConnection(profileId: string, file: string, encryptionKey?: string): Promise<OpenDb> {
  let p = conns.get(profileId);
  if (!p) {
    p = (async () => {
      const existed = existsSync(file);
      const open = openDbFile(file, encryptionKey);
      await open.client.execute("PRAGMA foreign_keys = ON");
      if ((await pendingMigrationCount(open.client)) > 0) {
        if (beforeMigrate && existed) await beforeMigrate(profileId, open);
        await migrateDb(open);
      }
      return open;
    })();
    p.catch(() => conns.delete(profileId));
    conns.set(profileId, p);
  }
  return p;
}

/**
 * @libsql/client's close() leaves the SQLite file open until its prepared statements are garbage
 * collected. Harmless on macOS/Linux, but Windows refuses to move or delete an open file, so after
 * closing we force a GC pass (gc is exposed at runtime; no `--expose-gc` flag needed). The native
 * finalizers that actually close the file run on a later event-loop turn, so we yield after each pass.
 */
let gcFn: (() => void) | undefined;
function collectGarbage() {
  try {
    if (!gcFn) {
      v8.setFlagsFromString("--expose_gc");
      gcFn = vm.runInNewContext("gc") as () => void;
    }
    gcFn();
  } catch {
    // GC not available in this runtime; callers still retry file operations.
  }
}
const nextTurn = () => new Promise<void>((r) => setImmediate(r));
export async function releaseFileHandles() {
  for (let i = 0; i < 2; i++) {
    collectGarbage();
    await nextTurn();
  }
}

export async function closeConnection(profileId: string): Promise<void> {
  const p = conns.get(profileId);
  if (!p) return;
  conns.delete(profileId);
  try {
    (await p).client.close();
  } catch {
    // already closed / failed to open
  }
  await releaseFileHandles();
}

export async function closeAllConnections(): Promise<void> {
  await Promise.all([...conns.keys()].map(closeConnection));
}
