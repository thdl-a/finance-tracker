import { mkdirSync } from "node:fs";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createDb } from "./client";
import { databaseUrl, loadEnvForScripts } from "./env";

async function main() {
  loadEnvForScripts();
  mkdirSync("data", { recursive: true });
  const { db, client } = createDb(databaseUrl());
  await migrate(db, { migrationsFolder: "drizzle" });
  client.close();
  console.log(`Migrated ${databaseUrl()}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
