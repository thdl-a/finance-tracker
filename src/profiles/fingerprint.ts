/**
 * A profile's fingerprint: SQLite's integrity check, the row count of every table and the total of
 * each account's latest balance. Two copies of the same data give the same fingerprint, so it proves
 * a move or a restored backup is complete (npm run profile -- fingerprint <id>).
 */
import { createHash } from "node:crypto";
import type { Client } from "@libsql/client";

export type Fingerprint = {
  integrity: string;
  tables: Record<string, number>;
  /** Sum of each account's latest balance snapshot (highest asOf, then highest id), in cents. */
  latestBalancesCents: number;
  /** Short hash of everything above, for comparing at a glance. */
  digest: string;
};

export async function fingerprint(client: Client): Promise<Fingerprint> {
  const integrity = String((await client.execute("PRAGMA integrity_check")).rows.map((r) => Object.values(r)[0]).join("; "));
  const names = (await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")).rows.map((r) => String(r.name));
  const tables: Record<string, number> = {};
  for (const name of names) {
    tables[name] = Number((await client.execute(`SELECT COUNT(*) AS n FROM "${name.replaceAll('"', '""')}"`)).rows[0].n);
  }
  const latest = names.includes("balance_snapshots")
    ? Number(
        (
          await client.execute(`
            SELECT COALESCE(SUM(balance_cents), 0) AS total FROM balance_snapshots s
            WHERE s.id = (SELECT id FROM balance_snapshots t WHERE t.account_id = s.account_id ORDER BY as_of DESC, id DESC LIMIT 1)`)
        ).rows[0].total,
      )
    : 0;
  const body = { integrity, tables, latestBalancesCents: latest };
  const digest = createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, 12);
  return { ...body, digest };
}
