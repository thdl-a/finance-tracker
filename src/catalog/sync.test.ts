import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeAllConnections } from "@/db/client";
import { accounts, cardProducts, changeLog } from "@/db/schema";
import { revertBatch } from "@/db/history";
import { createProfile, openProfileDb } from "@/profiles";
import { addCreditCard } from "@/services/setup";
import { syncCatalog } from "./sync";

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-sync-"));
  process.env.DATA_DIR = dir;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

describe("catalog sync", () => {
  it("renames cards named after their product, and leaves nicknames alone", async () => {
    const { db } = await openProfileDb((await createProfile({ name: "Sync test" })).id);
    const [product] = await db.select().from(cardProducts).where(eq(cardProducts.slug, "capital-one-venture"));
    const card = async (last4: string, nickname?: string) =>
      addCreditCard(db, { cardProductId: product.id, last4, nickname, balanceCents: 0, creditLimitCents: null, apr: null });
    const first = await card("1111");
    const plain = first.result.accountId;
    const named = (await card("2222", "Travel")).result.accountId;
    // As they were before the product was renamed.
    await db.update(cardProducts).set({ name: "Capital One Venture Rewards" }).where(eq(cardProducts.id, product.id));
    await db.update(accounts).set({ name: "Capital One Venture Rewards" }).where(eq(accounts.id, plain));
    for (const e of await db.select().from(changeLog).where(eq(changeLog.tableName, "accounts"))) {
      if (e.rowPk === String(plain)) await db.update(changeLog).set({ after: { ...e.after, name: "Capital One Venture Rewards" } }).where(eq(changeLog.id, e.id));
    }

    await syncCatalog(db);
    const nameOf = async (id: number) => (await db.select().from(accounts).where(eq(accounts.id, id)))[0].name;
    expect(await nameOf(plain)).toBe("Capital One Venture Rewards Credit Card");
    expect(await nameOf(named)).toBe("Travel");
    // The rename doesn't block undoing what was done before it.
    expect((await revertBatch(db, first.batchId)).ok).toBe(true);
  });
});
