/** Reference data every new profile starts with. Idempotent. Not recorded in undo history. */
import type { DB } from "./client";
import { yearlyLimits } from "./schema";
import { syncCatalog } from "@/catalog/sync";
import { syncRotatingCalendar } from "@/catalog/rotating";

/**
 * IRS limits (dollars). Update yearly; values for a year are only added if missing,
 * so user edits are never overwritten.
 */
export const IRS_LIMITS: { year: number; kind: (typeof yearlyLimits.$inferInsert)["kind"]; dollars: number }[] = [
  { year: 2026, kind: "401k_employee", dollars: 24_500 },
  { year: 2026, kind: "401k_catchup", dollars: 8_000 },
  { year: 2026, kind: "401k_catchup_60_63", dollars: 11_250 },
  { year: 2026, kind: "ira", dollars: 7_500 },
  { year: 2026, kind: "ira_catchup", dollars: 1_100 },
  { year: 2026, kind: "hsa_self", dollars: 4_400 },
  { year: 2026, kind: "hsa_family", dollars: 8_750 },
  // IRS Notice 2026-66 (announced 2026-11-12). HSA 2027 limits not entered yet.
  { year: 2027, kind: "401k_employee", dollars: 25_500 },
  { year: 2027, kind: "401k_catchup", dollars: 8_500 },
  { year: 2027, kind: "401k_catchup_60_63", dollars: 11_750 },
  { year: 2027, kind: "ira", dollars: 7_500 },
  { year: 2027, kind: "ira_catchup", dollars: 1_100 },
];

export async function seedProfile(db: DB) {
  await db
    .insert(yearlyLimits)
    .values(IRS_LIMITS.map((l) => ({ year: l.year, kind: l.kind, amountCents: l.dollars * 100 })))
    .onConflictDoNothing();
  await syncCatalog(db);
  await syncRotatingCalendar(db);
}
