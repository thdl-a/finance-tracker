import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { balanceSnapshots, syncSeen } from "@/db/schema";
import { recordChanges, revertBatch, undoRedoTargets } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { addAccount } from "@/services/setup";

const dir = mkdtempSync(path.join(tmpdir(), "history-origin-"));
let db: DB;

beforeAll(async () => {
  process.env.DATA_DIR = dir;
  const p = await createProfile({ name: "Test", birthYear: 1990 });
  db = (await openProfileDb(p.id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true });
});

const syncBatch = (accountId: number, cents: number) =>
  recordChanges(db, "Synced 0 transactions and 1 balance from SimpleFIN", async (rec) => {
    await rec.insert(balanceSnapshots, { accountId, asOf: "2026-12-10", balanceCents: cents, source: "sync" });
    // The ledger is written in the same transaction (rec.tx) but outside history (UNTRACKED).
    // Writing through `db` here would wait forever on the batch's own transaction (SQLITE_BUSY).
    await rec.tx.insert(syncSeen).values({ provider: "simplefin", externalId: `acct:${cents}`, seenAt: "2026-12-10T07:00:00Z" });
  }, { origin: "sync" });

describe("bank-sync batches and the Undo button", () => {
  it("the sidebar Undo skips sync batches and still undoes your last change", async () => {
    await addAccount(db, { name: "Everyday Checking", type: "checking", balanceCents: 100_000 });
    const [account] = await db.query.accounts.findMany();
    const { batchId } = await syncBatch(account.id, 123_400);

    const { undo } = await undoRedoTargets(db);
    expect(undo?.title).toMatch(/Everyday Checking|account/i);
    expect(undo?.id).not.toBe(batchId);
  });

  it("says when a sync still in effect came after the change Undo would revert", async () => {
    await addAccount(db, { name: "Rainy Day", type: "savings", balanceCents: 5_000 });
    const rainy = (await db.query.accounts.findMany()).find((a) => a.name === "Rainy Day")!;
    expect((await undoRedoTargets(db)).syncAfterUndo).toBe(false);
    const { batchId } = await syncBatch(rainy.id, 7_700);
    expect(await undoRedoTargets(db)).toMatchObject({ syncAfterUndo: true, undo: expect.objectContaining({ title: expect.stringMatching(/Rainy Day/) }) });
    // With that sync undone, one-click Undo is safe again.
    await revertBatch(db, batchId);
    expect((await undoRedoTargets(db)).syncAfterUndo).toBe(false);
  });

  it("a sync batch can still be undone from History; its ledger rows stay", async () => {
    const [account] = await db.query.accounts.findMany();
    const { batchId } = await syncBatch(account.id, 222_200);
    const before = await db.select().from(syncSeen);
    const r = await revertBatch(db, batchId);
    if (!r.ok) throw new Error("revert failed");
    expect(await db.select().from(balanceSnapshots).where(eq(balanceSnapshots.balanceCents, 222_200))).toHaveLength(0);
    expect(await db.select().from(syncSeen)).toEqual(before);
    // Undoing the sync isn't offered as a Redo either.
    const { redo } = await undoRedoTargets(db);
    expect(redo?.id).not.toBe(r.revertBatchId);
  });
});
