import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections } from "@/db/client";
import { accounts, balanceSnapshots, creditCards, yearlyLimits } from "@/db/schema";
import { recordChanges, revertBatch, listBatches, latestUndoable, undoRedoTargets } from "@/db/history";
import {
  createProfile,
  createRestorePoint,
  deleteProfile,
  duplicateProfile,
  listDeletedProfiles,
  listProfiles,
  listRestorePoints,
  openProfileDb,
  purgeDeletedProfile,
  restoreDeletedProfile,
  restoreFromPoint,
  updateProfile,
  paths,
  checkProfilePin,
  needsPin,
  resetProfilePin,
  setProfilePin,
  getProfile,
  checkTrashPin,
} from "@/profiles";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-test-"));
  process.env.DATA_DIR = dir;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("profiles", () => {
  it("creates, renames, rejects duplicates, and seeds reference data", async () => {
    const p = await createProfile({ name: "Alex" });
    expect(listProfiles().map((x) => x.name)).toEqual(["Alex"]);
    const { db } = await openProfileDb(p.id);
    expect((await db.select().from(yearlyLimits)).length).toBeGreaterThan(0);
    await expect(createProfile({ name: "alex" })).rejects.toThrow(/already exists/);
    expect(updateProfile(p.id, { name: "Alex R", color: "teal" }).name).toBe("Alex R");
  });

  it("keeps profiles' data separate", async () => {
    const a = await createProfile({ name: "Sam" });
    const b = await createProfile({ name: "Jo" });
    const dbA = (await openProfileDb(a.id)).db;
    await dbA.insert(accounts).values({ name: "Checking", type: "checking" });
    const dbB = (await openProfileDb(b.id)).db;
    expect(await dbB.select().from(accounts)).toHaveLength(0);
  });

  it("deletes to trash, restores, and purges", async () => {
    const p = await createProfile({ name: "Temp" });
    const { db } = await openProfileDb(p.id);
    await db.insert(accounts).values({ name: "Savings", type: "savings" });
    const deleted = await deleteProfile(p.id);
    expect(listProfiles().some((x) => x.id === p.id)).toBe(false);
    expect(listDeletedProfiles().map((d) => d.trashId)).toContain(deleted.trashId);

    const restored = restoreDeletedProfile(deleted.trashId);
    const rdb = (await openProfileDb(restored.id)).db;
    expect((await rdb.select().from(accounts))[0].name).toBe("Savings");

    const again = await deleteProfile(restored.id);
    purgeDeletedProfile(again.trashId);
    expect(listDeletedProfiles().some((d) => d.trashId === again.trashId)).toBe(false);
  });

  it("duplicates a profile for what-ifs", async () => {
    const p = await createProfile({ name: "Original" });
    await (await openProfileDb(p.id)).db.insert(accounts).values({ name: "Brokerage", type: "brokerage" });
    const copy = await duplicateProfile(p.id, "What if");
    expect((await (await openProfileDb(copy.id)).db.select().from(accounts))[0].name).toBe("Brokerage");
  });

  it("restore points: create, restore (with automatic undo point)", async () => {
    const p = await createProfile({ name: "Restore" });
    const open = await openProfileDb(p.id);
    await open.db.insert(accounts).values({ name: "Before", type: "checking" });
    const rp = await createRestorePoint(p.id, "Before experiment");
    await (await openProfileDb(p.id)).db.insert(accounts).values({ name: "After", type: "checking" });

    const auto = await restoreFromPoint(p.id, rp.id);
    expect(auto.kind).toBe("auto");
    const names = (await (await openProfileDb(p.id)).db.select().from(accounts)).map((a) => a.name);
    expect(names).toEqual(["Before"]);
    expect(listRestorePoints(p.id).length).toBe(2);
    expect(existsSync(paths.restorePointsDir(p.id))).toBe(true);
  });
});

describe("change history (undo/redo)", () => {
  it("records a batch and reverts it, then redoes it", async () => {
    const p = await createProfile({ name: "History" });
    const { db } = await openProfileDb(p.id);

    const { result: acct, batchId } = await recordChanges(db, "Added Freedom Flex", async (rec) => {
      const a = await rec.insert(accounts, { name: "Freedom Flex", type: "credit_card", isLiability: true });
      await rec.insert(creditCards, { accountId: a.id, last4: "1234", creditLimitCents: 500_000, apr: 0.2499 });
      await rec.insert(balanceSnapshots, { accountId: a.id, asOf: "2026-12-01", balanceCents: 120_000 });
      return a;
    });
    expect(batchId).toBeGreaterThan(0);

    const undo = await revertBatch(db, batchId);
    expect(undo.ok).toBe(true);
    expect(await db.select().from(accounts).where(eq(accounts.id, acct.id))).toHaveLength(0);
    expect(await db.select().from(creditCards)).toHaveLength(0);

    // Redo = revert the revert.
    const redo = await revertBatch(db, (undo as { revertBatchId: number }).revertBatchId);
    expect(redo.ok).toBe(true);
    expect(await db.select().from(balanceSnapshots)).toHaveLength(1);
    expect((await listBatches(db)).map((b) => b.label)).toEqual([
      "Redo: Added Freedom Flex",
      "Undo: Added Freedom Flex",
      "Added Freedom Flex",
    ]);
  });

  it("undoing an update restores the old values", async () => {
    const p = await createProfile({ name: "Updates" });
    const { db } = await openProfileDb(p.id);
    const { result: a } = await recordChanges(db, "Add", (rec) => rec.insert(accounts, { name: "Ally", type: "hysa", annualRate: 0.04 }));
    const { batchId } = await recordChanges(db, "Change APY", (rec) => rec.update(accounts, a.id, { annualRate: 0.035 }));
    await revertBatch(db, batchId);
    expect((await db.select().from(accounts).where(eq(accounts.id, a.id)))[0].annualRate).toBe(0.04);
  });

  it("undoing a delete brings back dependent rows", async () => {
    const p = await createProfile({ name: "Deletes" });
    const { db } = await openProfileDb(p.id);
    const { result: a } = await recordChanges(db, "Add card", async (rec) => {
      const acc = await rec.insert(accounts, { name: "Discover it", type: "credit_card", isLiability: true });
      await rec.insert(creditCards, { accountId: acc.id, last4: "9999", creditLimitCents: 300_000, apr: 0.22 });
      await rec.insert(balanceSnapshots, { accountId: acc.id, asOf: "2026-12-01", balanceCents: 5_000 });
      return acc;
    });
    const { batchId } = await recordChanges(db, "Delete card", (rec) => rec.delete(accounts, a.id));
    expect(await db.select().from(creditCards)).toHaveLength(0);
    expect((await revertBatch(db, batchId)).ok).toBe(true);
    expect(await db.select().from(creditCards)).toHaveLength(1);
    expect(await db.select().from(balanceSnapshots)).toHaveLength(1);
  });

  it("reports conflicts instead of overwriting newer edits, unless forced", async () => {
    const p = await createProfile({ name: "Conflicts" });
    const { db } = await openProfileDb(p.id);
    const { result: a } = await recordChanges(db, "Add", (rec) => rec.insert(accounts, { name: "TD", type: "checking" }));
    const first = await recordChanges(db, "Rename 1", (rec) => rec.update(accounts, a.id, { name: "TD Checking" }));
    await recordChanges(db, "Rename 2", (rec) => rec.update(accounts, a.id, { name: "TD Bank" }));

    const r = await revertBatch(db, first.batchId);
    expect(r.ok).toBe(false);
    expect((await db.select().from(accounts))[0].name).toBe("TD Bank");

    expect((await revertBatch(db, first.batchId, { force: true })).ok).toBe(true);
    expect((await db.select().from(accounts))[0].name).toBe("TD");
  });

  it("skips empty batches and refuses double-reverts", async () => {
    const p = await createProfile({ name: "Empty" });
    const { db } = await openProfileDb(p.id);
    const { result: a } = await recordChanges(db, "Add", (rec) => rec.insert(accounts, { name: "X", type: "checking" }));
    const noop = await recordChanges(db, "No change", (rec) => rec.update(accounts, a.id, { name: "X" }));
    expect(noop.batchId).toBe(0);
    const latest = await latestUndoable(db);
    expect(latest!.label).toBe("Add");
    await revertBatch(db, latest!.id);
    expect(await revertBatch(db, latest!.id)).toMatchObject({ ok: false, alreadyReverted: true });
  });
});

describe("undo/redo buttons", () => {
  it("repeated Undo walks back; Redo walks forward; a new action clears Redo", async () => {
    const { db } = await openProfileDb((await createProfile({ name: "UndoRedo" })).id);
    const add = (name: string) => recordChanges(db, `Add ${name}`, (rec) => rec.insert(accounts, { name, type: "checking" }));
    await add("A");
    await add("B");
    const undo = async () => revertBatch(db, (await undoRedoTargets(db)).undo!.id);
    const redo = async () => revertBatch(db, (await undoRedoTargets(db)).redo!.id);
    const names = async () => (await db.select().from(accounts)).map((a) => a.name).sort();

    await undo();
    expect(await names()).toEqual(["A"]);
    expect((await undoRedoTargets(db)).undo?.title).toBe("Add A"); // not "redo B"
    await undo();
    expect(await names()).toEqual([]);
    expect((await undoRedoTargets(db)).undo).toBeUndefined();
    expect((await undoRedoTargets(db)).redo?.title).toBe("Add A");
    await redo();
    expect(await names()).toEqual(["A"]);
    expect((await undoRedoTargets(db)).redo?.title).toBe("Add B");
    await undo();
    expect(await names()).toEqual([]);
    await redo();
    await add("C");
    expect((await undoRedoTargets(db)).redo).toBeUndefined();
    expect((await undoRedoTargets(db)).undo?.title).toBe("Add C");
  });

  it("an undo with nothing left to change still moves the button on", async () => {
    const { db } = await openProfileDb((await createProfile({ name: "Gone" })).id);
    await recordChanges(db, "Add X", (rec) => rec.insert(accounts, { name: "X", type: "checking" }));
    const { batchId } = await recordChanges(db, "Add Y", (rec) => rec.insert(accounts, { name: "Y", type: "checking" }));
    await db.delete(accounts).where(eq(accounts.name, "Y")); // removed outside history
    expect(await revertBatch(db, batchId)).toMatchObject({ ok: true });
    expect((await undoRedoTargets(db)).undo?.title).toBe("Add X");
  });
});

describe("catalog sync", () => {
  it("seeds the catalog into new profiles and is idempotent", async () => {
    const { cardProducts, rewardRules } = await import("@/db/schema");
    const { syncCatalog, catalog } = await import("@/catalog/sync");
    const p = await createProfile({ name: "Catalog" });
    const { db } = await openProfileDb(p.id);
    expect(await db.select().from(cardProducts)).toHaveLength(catalog.cards.length);
    const before = (await db.select().from(rewardRules)).length;
    const again = await syncCatalog(db);
    expect(again.inserted).toBe(0);
    expect((await db.select().from(rewardRules)).length).toBe(before);
    const custom = (await db.select().from(rewardRules)).find((r) => r.kind === "top_category");
    expect(custom?.eligibleCategories).toContain("dining");
  });
});

describe("profile PINs", () => {
  it("every profile needs one except the demo; set, check, count wrong tries, reset", async () => {
    const p = await createProfile({ name: "Pin Person" });
    const demo = await createProfile({ name: "Pin Demo", demo: true });
    expect(needsPin(p)).toBe(true);
    expect(needsPin(demo)).toBe(false);
    expect(p.pin).toBeNull();
    expect(() => setProfilePin(p.id, "12")).toThrow(/4 digits/);
    setProfilePin(p.id, "2580");
    const now = Date.now();
    expect(checkProfilePin(p.id, "2580", now)).toEqual({ ok: true });
    expect(checkProfilePin(p.id, "0000", now)).toEqual({ ok: false, waitSeconds: 0 });
    expect(checkProfilePin(p.id, "0000", now)).toEqual({ ok: false, waitSeconds: 0 });
    expect(checkProfilePin(p.id, "0000", now)).toEqual({ ok: false, waitSeconds: 30 });
    // While waiting, even the right PIN isn't checked.
    expect(checkProfilePin(p.id, "2580", now + 1000)).toEqual({ ok: false, waitSeconds: 29 });
    expect(checkProfilePin(p.id, "2580", now + 31_000)).toEqual({ ok: true });
    expect(getProfile(p.id).pin?.failures).toBe(0);
    resetProfilePin(p.id);
    expect(getProfile(p.id).pin).toBeNull();
  });

  it("a copy keeps the PIN; a restored profile keeps its PIN", async () => {
    const p = await createProfile({ name: "Pin Copy" });
    setProfilePin(p.id, "1470");
    const copy = await duplicateProfile(p.id, "Pin Copy 2");
    expect(checkProfilePin(copy.id, "1470")).toEqual({ ok: true });
    const { trashId } = await deleteProfile(p.id);
    expect(listDeletedProfiles().find((d) => d.trashId === trashId)?.profile.pin).not.toBeNull();
    const back = restoreDeletedProfile(trashId);
    expect(checkProfilePin(back.id, "1470")).toEqual({ ok: true });
  });

  it("a deleted profile's PIN is counted in its trash entry, carrying on its wait", async () => {
    const p = await createProfile({ name: "Pin Trash" });
    setProfilePin(p.id, "3690");
    const now = Date.now();
    checkProfilePin(p.id, "0000", now);
    checkProfilePin(p.id, "0000", now);
    const { trashId } = await deleteProfile(p.id);
    expect(checkTrashPin(trashId, "0000", now)).toEqual({ ok: false, waitSeconds: 30 });
    expect(checkTrashPin(trashId, "3690", now + 1000)).toEqual({ ok: false, waitSeconds: 29 });
    expect(listDeletedProfiles().find((d) => d.trashId === trashId)?.profile.pin?.failures).toBe(3);
    expect(checkTrashPin(trashId, "3690", now + 31_000)).toEqual({ ok: true });
  });

  it("a copy of the demo isn't the demo, and doesn't carry wrong tries", async () => {
    const demo = await createProfile({ name: "Pin Demo Src", demo: true });
    const copy = await duplicateProfile(demo.id, "Pin Demo Copy");
    expect(copy.demo).toBe(false);
    expect(needsPin(copy)).toBe(true);
    const p = await createProfile({ name: "Pin Tries" });
    setProfilePin(p.id, "1212");
    checkProfilePin(p.id, "0000");
    expect((await duplicateProfile(p.id, "Pin Tries 2")).pin?.failures).toBe(0);
  });
});
