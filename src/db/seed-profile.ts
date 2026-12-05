/** Reference data every new profile starts with. Idempotent. Not recorded in undo history. */
import type { DB } from "./client";
import { rothPhaseouts, yearlyLimits, type FilingStatus } from "./schema";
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

/**
 * Roth IRA MAGI phase-out ranges (dollars). Head of household, and married filing separately when
 * the spouses lived apart all year, use the single range.
 * 2026: IRS IR-2025-111 https://www.irs.gov/newsroom/401k-limit-increases-to-24500-for-2026-ira-limit-increases-to-7500
 * 2027: IRS Notice 2026-66 https://irs.gov/newsroom/401k-limit-increases-to-25500-for-2027-ira-limit-remains-7500
 * (married filing separately, lived with spouse, is $0-$10,000 by statute and not indexed.)
 */
const ROTH_PHASEOUTS: Record<number, Record<FilingStatus, [number, number]>> = {
  2026: { single: [153_000, 168_000], head_of_household: [153_000, 168_000], married_separate_apart: [153_000, 168_000], married_joint: [242_000, 252_000], married_separate: [0, 10_000] },
  2027: { single: [158_000, 173_000], head_of_household: [158_000, 173_000], married_separate_apart: [158_000, 173_000], married_joint: [250_000, 260_000], married_separate: [0, 10_000] },
};

export async function seedProfile(db: DB) {
  await db
    .insert(rothPhaseouts)
    .values(
      Object.entries(ROTH_PHASEOUTS).flatMap(([year, byStatus]) =>
        Object.entries(byStatus).map(([filingStatus, [lo, hi]]) => ({
          year: Number(year),
          filingStatus: filingStatus as FilingStatus,
          lowerCents: lo * 100,
          upperCents: hi * 100,
        })),
      ),
    )
    .onConflictDoNothing();
  await db
    .insert(yearlyLimits)
    .values(IRS_LIMITS.map((l) => ({ year: l.year, kind: l.kind, amountCents: l.dollars * 100 })))
    .onConflictDoNothing();
  await syncCatalog(db);
  await syncRotatingCalendar(db);
}
