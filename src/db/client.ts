import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";
import { databaseUrl } from "./env";

export type DB = LibSQLDatabase<typeof schema>;

export function createDb(url = databaseUrl(), encryptionKey = process.env.DATABASE_ENCRYPTION_KEY || undefined): {
  db: DB;
  client: Client;
} {
  const client = createClient({ url, encryptionKey });
  return { db: drizzle(client, { schema }), client };
}

// Reuse one connection across hot reloads in dev.
const globalForDb = globalThis as unknown as { __financeDb?: { db: DB; client: Client } };

export function getDb(): DB {
  if (!globalForDb.__financeDb) {
    globalForDb.__financeDb = createDb();
    void globalForDb.__financeDb.client.execute("PRAGMA foreign_keys = ON");
  }
  return globalForDb.__financeDb.db;
}
