import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { createProfile, openProfileDb } from "@/profiles";
import { addRetirementAccount } from "./setup";
import { addIraContribution, deleteIraContribution, loadRetirement } from "./retirement";

let dir: string;
let db: DB;
let rothId: number;
const fmt = (c: number) => `$${c / 100}`;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-ira-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "IRA", birthYear: 1990 })).id)).db;
  const { result } = await addRetirementAccount(db, {
    kind: "roth_ira",
    name: "Roth",
    balanceCents: 1_000_000,
    asOf: "2026-06-01",
    contributedThisYearCents: 200_000,
  });
  rothId = result.accountId;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("IRA contributions by tax year", () => {
  it("setup amount becomes a contribution for that year", async () => {
    const v = await loadRetirement(db, fmt, "2026-07-01");
    expect(v.roth[0].taxYears).toEqual([
      { taxYear: 2026, deadline: "2027-04-15", confirmed: false, contributedCents: 200_000, limitCents: 750_000, roomLeftCents: 550_000 },
    ]);
  });

  it("Jan–Apr 15 shows both years; prior-year contribution counts toward it", async () => {
    await addIraContribution(db, { accountId: rothId, date: "2027-03-01", taxYear: 2026, amountCents: 550_000 });
    await addIraContribution(db, { accountId: rothId, date: "2027-03-02", taxYear: 2027, amountCents: 100_000 });
    const v = await loadRetirement(db, fmt, "2027-03-10");
    const [prior, current] = v.roth[0].taxYears;
    expect(prior).toMatchObject({ taxYear: 2026, contributedCents: 750_000, roomLeftCents: 0 });
    expect(current).toMatchObject({ taxYear: 2027, contributedCents: 100_000 });
    expect(v.roth[0].plan.contributedCents).toBe(100_000);

    const after = await loadRetirement(db, fmt, "2027-04-16");
    expect(after.roth[0].taxYears.map((t) => t.taxYear)).toEqual([2027]);
  });

  it("rejects a prior-year contribution after the deadline; deletes are undoable", async () => {
    await expect(
      addIraContribution(db, { accountId: rothId, date: "2027-05-01", taxYear: 2026, amountCents: 100 }),
    ).rejects.toThrow(/only count toward 2027/);
    const v = await loadRetirement(db, fmt, "2027-03-10");
    const { batchId } = await deleteIraContribution(db, v.roth[0].contributions[0].id);
    expect(batchId).toBeGreaterThan(0);
  });
});
