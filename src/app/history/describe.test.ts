import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAllConnections, type DB } from "@/db/client";
import { recordChanges, revertBatch } from "@/db/history";
import * as schema from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { addAccount } from "@/services/setup";
import { savePlanSettings } from "@/services/plan";
import { describeChange, FIELDS, HIDDEN, isHidden, type Lookup } from "./describe";
import { balanceHints, batchDetails } from "./details";

const UNTRACKED = new Set(["change_batches", "change_log", "fx_rates", "sync_seen", "sync_runs"]);
const nobody: Lookup = { account: () => null, card: () => null, loan: () => null, product: () => null, income: () => null, bill: () => null, previousBalance: () => null };

describe("field list", () => {
  it("has plain words for every column, or says it's hidden", () => {
    const missing: string[] = [];
    for (const table of Object.values(schema)) {
      if (!table || typeof table !== "object" || !(Symbol.for("drizzle:IsDrizzleTable") in table)) continue;
      const cfg = getTableConfig(table as SQLiteTable);
      if (UNTRACKED.has(cfg.name)) continue;
      for (const [key, col] of Object.entries(table as unknown as Record<string, { name?: string }>)) {
        if (!cfg.columns.some((c) => c === (col as unknown))) continue;
        if (!FIELDS[cfg.name]?.fields[key] && !isHidden(cfg.name, key)) missing.push(`${cfg.name}.${key}`);
      }
    }
    expect(missing, "add these to FIELDS or HIDDEN in describe.ts").toEqual([]);
  });

  it("never both shows and hides a column", () => {
    for (const [table, columns] of Object.entries(HIDDEN)) for (const c of columns) expect(FIELDS[table].fields[c], `${table}.${c}`).toBeUndefined();
  });
});

describe("describeChange", () => {
  it("shows only what changed, before and after", () => {
    const row = { id: 1, name: "Rent", kind: "bill", amountCents: 150_000, currency: "USD", frequency: "monthly", nextChargeOn: "2027-01-01", active: true };
    expect(describeChange({ tableName: "recurring_expenses", rowPk: "1", action: "update", before: row, after: { ...row, amountCents: 162_550, nextChargeOn: "2027-02-01", active: false } }, nobody)).toEqual({
      name: "Rent",
      kind: "Bill",
      action: "changed",
      lines: [
        { label: "Amount", before: "$1,500.00", after: "$1,625.50" },
        { label: "Next charge", before: "Jan 1, 2027", after: "Feb 1, 2027" },
        { label: "In your plan", before: "Yes", after: "No, paused" },
      ],
    });
  });

  it("keeps the bank's ids and unknown settings to itself", () => {
    const link = describeChange({ tableName: "sync_links", rowPk: "1", action: "insert", before: null, after: { id: 1, accountId: 2, remoteAccountId: "ACT-secret", remoteName: "Everyday Checking" } }, nobody);
    const setting = describeChange({ tableName: "app_settings", rowPk: "x", action: "insert", before: null, after: { key: "x.token", value: '"secret"' } }, nobody);
    expect(JSON.stringify([link, setting])).not.toMatch(/secret|token/);
    expect(setting).toMatchObject({ name: "Setting", lines: [] });
  });
});

describe("from a profile's history", () => {
  let dir: string;
  let db: DB;
  let accountId: number;
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "finance-history-"));
    process.env.DATA_DIR = dir;
    db = (await openProfileDb((await createProfile({ name: "History" })).id)).db;
    const { result } = await addAccount(db, { name: "Everyday Checking", type: "checking", balanceCents: 100_000, asOf: "2026-11-01" });
    accountId = result.id;
  });
  afterAll(async () => {
    await closeAllConnections();
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });

  it("shows a new balance next to the one it replaced, and a hint for the list", async () => {
    const { batchId } = await recordChanges(db, "Updated 1 balance", (rec) => rec.insert(schema.balanceSnapshots, { accountId, asOf: "2026-12-01", balanceCents: 123_456 }));
    const { items, more } = await batchDetails(db, batchId);
    expect(more).toBe(0);
    expect(items).toEqual([
      {
        name: "Everyday Checking",
        kind: "Balance",
        action: "changed",
        lines: [
          { label: "Balance", before: "$1,000.00", after: "$1,234.56" },
          { label: "As of", before: "Nov 1, 2026", after: "Dec 1, 2026" },
        ],
      },
    ]);
    expect((await balanceHints(db, [batchId])).get(batchId)).toEqual({ date: "Dec 1, 2026", text: "Everyday Checking $1,234.56" });
  });

  it("explains settings kept as JSON", async () => {
    const base = { expectedReturn: 0.07, cushionMonths: 1, emergencyMonths: 3, spendingMonthlyCents: null };
    await savePlanSettings(db, base);
    const { batchId } = await savePlanSettings(db, { ...base, emergencyMonths: 6 });
    expect((await batchDetails(db, batchId)).items).toEqual([{ name: "Plan settings", kind: "Setting", action: "changed", lines: [{ label: "Emergency fund", before: "3 months", after: "6 months" }] }]);
  });

  it("names an undone redo as an undo again", async () => {
    const { batchId } = await recordChanges(db, "Renamed", (rec) => rec.update(schema.accounts, accountId, { name: "Daily Checking" }));
    let last = batchId;
    for (let i = 0; i < 3; i++) {
      const res = await revertBatch(db, last);
      if (!res.ok) throw new Error("revert failed");
      last = res.revertBatchId;
    }
    const labels = (await db.select().from(schema.changeBatches)).map((b) => b.label).filter((l) => l.endsWith("Renamed"));
    expect(labels).toEqual(["Renamed", "Undo: Renamed", "Redo: Renamed", "Undo: Renamed"]);
  });
});
