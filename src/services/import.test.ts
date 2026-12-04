import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { listBatches, revertBatch } from "@/db/history";
import { accounts, transactions } from "@/db/schema";
import { ImportConfigError } from "@/importers";
import { fixture } from "@/importers/__fixtures__/load";
import { createProfile, openProfileDb } from "@/profiles";
import { MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, ImportServiceError, commitImport, previewImport } from "./import";

let dir: string;
let db: DB;
let cardId: number;
let otherId: number;
let cadId: number;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-import-test-"));
  process.env.DATA_DIR = dir;
  const profile = await createProfile({ name: "Importer" });
  db = (await openProfileDb(profile.id)).db;
  const [card, other, cad] = await db
    .insert(accounts)
    .values([
      { name: "Chase card", type: "credit_card", isLiability: true },
      { name: "Second card", type: "credit_card", isLiability: true },
      { name: "Canadian", type: "checking", currency: "CAD" },
    ])
    .returning();
  cardId = card.id;
  otherId = other.id;
  cadId = cad.id;
});

afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const csv = fixture("chase-card.csv"); // 6 data rows, 1 of them a card payment
const lines = csv.trimEnd().split("\n");
const header = lines[0];
const partial = [header, ...lines.slice(1, 4)].join("\n") + "\n"; // first 3 data rows
const rowsFor = (d: DB, accountId: number) => d.select().from(transactions).where(eq(transactions.accountId, accountId));

/** A fresh profile with one card account, for tests that need an empty database. */
async function freshAccount(name: string) {
  const profile = await createProfile({ name });
  const fdb = (await openProfileDb(profile.id)).db;
  const [acct] = await fdb.insert(accounts).values({ name: "Card", type: "credit_card" }).returning();
  return { db: fdb, accountId: acct.id };
}

describe("commitImport", () => {
  it("inserts rows with all fields, as one labeled batch", async () => {
    const out = await commitImport(db, csv, { accountId: cardId, fileName: "chase-card.csv" });
    expect(out).toMatchObject({ inserted: 6, duplicatesSkipped: 0, errors: 0, label: "Imported 6 transactions from chase-card.csv" });

    const rows = await rowsFor(db, cardId);
    expect(rows).toHaveLength(6);
    const coffee = rows.find((r) => r.description?.includes("COFFEE"))!;
    expect(coffee).toMatchObject({
      date: "2026-01-05",
      source: "csv",
      currency: "USD",
      fxRate: null,
      isTransfer: false,
      rawCategory: "Food & Drink",
    });
    expect(coffee.amountUsdCents).toBe(coffee.amountCents);
    expect(coffee.externalId).toBeTruthy();
    expect(rows.every((r) => r.category.length > 0)).toBe(true);

    const [batch] = await listBatches(db, { limit: 1 });
    expect(batch.id).toBe(out.batchId);
    expect(batch.label).toBe(out.label);
    expect(batch.changeCount).toBe(6);
  });

  it("flags transfers and files them under 'other'", async () => {
    const rows = await rowsFor(db, cardId);
    const payment = rows.find((r) => r.description === "AUTOMATIC PAYMENT - THANK YOU")!;
    expect(payment.isTransfer).toBe(true);
    expect(payment.category).toBe("other");
    expect(payment.amountCents).toBe(-50000); // money in on a card
    expect(rows.filter((r) => r.isTransfer)).toHaveLength(1);
  });

  it("re-importing the same file inserts nothing and counts duplicates", async () => {
    const before = await listBatches(db);
    const out = await commitImport(db, csv, { accountId: cardId, fileName: "chase-card.csv" });
    expect(out).toMatchObject({ inserted: 0, duplicatesSkipped: 6, errors: 0, batchId: null });
    expect(await rowsFor(db, cardId)).toHaveLength(6);
    expect((await listBatches(db)).length).toBe(before.length); // no empty batch left behind
  });

  it("an overlapping file inserts only the new rows", async () => {
    const first = await commitImport(db, partial, { accountId: otherId, fileName: "jan-1.csv" });
    expect(first.inserted).toBe(3);

    const next = await commitImport(db, csv, { accountId: otherId, fileName: "jan-all.csv" });
    expect(next).toMatchObject({ inserted: 3, duplicatesSkipped: 3, label: "Imported 3 transactions from jan-all.csv" });
    expect(await rowsFor(db, otherId)).toHaveLength(6);
  });

  it("scopes duplicates to the account", async () => {
    // The same file went into two different accounts above without clashing.
    expect(await rowsFor(db, cardId)).toHaveLength(6);
    expect(await rowsFor(db, otherId)).toHaveLength(6);
  });

  it("can be undone with revertBatch and imported again afterwards", async () => {
    const { db: udb, accountId } = await freshAccount("Undo");
    const out = await commitImport(udb, csv, { accountId, fileName: "x.csv" });
    expect(out.inserted).toBe(6);

    const res = await revertBatch(udb, out.batchId!);
    expect(res.ok).toBe(true);
    expect(await udb.select().from(transactions)).toHaveLength(0);

    const again = await commitImport(udb, csv, { accountId, fileName: "x.csv" });
    expect(again.inserted).toBe(6);
  });

  it("uses singular wording and a default name", async () => {
    const { db: udb, accountId } = await freshAccount("One row");
    const out = await commitImport(udb, [header, lines[1]].join("\n"), { accountId });
    expect(out.label).toBe("Imported 1 transaction from pasted CSV");
  });

  it("supports a manual mapping", async () => {
    const { db: udb, accountId } = await freshAccount("Manual");
    const text = "When,What,How much\n2026-02-01,Corner store,12.34\n2026-02-02,Refund,-5.00\n";
    const out = await commitImport(udb, text, {
      accountId,
      mapping: { dateColumn: "When", descriptionColumn: "What", amount: { kind: "single", column: "How much" } },
    });
    expect(out.inserted).toBe(2);
    const rows = await udb.select().from(transactions);
    expect(rows.map((r) => r.amountCents).sort((a, b) => a - b)).toEqual([-500, 1234]);
  });
});

describe("previewImport", () => {
  it("reports new and duplicate rows without writing", async () => {
    const { db: udb, accountId } = await freshAccount("Preview");

    const first = await previewImport(udb, partial, { accountId });
    expect(first.counts).toMatchObject({ total: 3, new: 3, duplicates: 0, errors: 0 });
    expect(first.preset).toBe("chase-card");
    expect(await udb.select().from(transactions)).toHaveLength(0);

    await commitImport(udb, partial, { accountId });
    const second = await previewImport(udb, csv, { accountId });
    expect(second.counts).toMatchObject({ total: 6, new: 3, duplicates: 3, transfers: 1 });
    expect(second.rows.filter((r) => r.duplicate)).toHaveLength(3);
    expect(second.rows.find((r) => r.isTransfer)?.category).toBe("other");
  });

  it("surfaces row errors", async () => {
    const bad = `${header}\n01/05/2026,01/06/2026,OK ROW,Groceries,Sale,-1.00,\nnot a date,x,BAD ROW,,Sale,-2.00,\n`;
    const p = await previewImport(db, bad, { accountId: cardId });
    expect(p.counts).toMatchObject({ total: 2, errors: 1 });
    expect(p.errors).toHaveLength(1);
    expect(p.errors[0].rowNumber).toBe(3);
  });
});

describe("guards", () => {
  it("rejects an unknown account", async () => {
    await expect(commitImport(db, csv, { accountId: 99999 })).rejects.toMatchObject({ code: "ACCOUNT_NOT_FOUND" });
    await expect(previewImport(db, csv, { accountId: 99999 })).rejects.toBeInstanceOf(ImportServiceError);
    expect(await rowsFor(db, 99999)).toHaveLength(0);
  });

  it("rejects non-USD accounts", async () => {
    await expect(commitImport(db, csv, { accountId: cadId })).rejects.toMatchObject({ code: "UNSUPPORTED_CURRENCY" });
  });

  it("rejects oversized files", async () => {
    const big = "x".repeat(MAX_IMPORT_BYTES + 1);
    await expect(commitImport(db, big, { accountId: cardId })).rejects.toMatchObject({ code: "FILE_TOO_LARGE" });
  });

  it("rejects files with too many rows", async () => {
    const rows = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `01/05/2026,01/06/2026,ROW ${i},Groceries,Sale,-1.00,`);
    const text = [header, ...rows].join("\n");
    expect(text.length).toBeLessThan(MAX_IMPORT_BYTES);
    await expect(previewImport(db, text, { accountId: cardId })).rejects.toMatchObject({ code: "TOO_MANY_ROWS" });
  });

  it("passes through importer config errors and writes nothing", async () => {
    const before = (await rowsFor(db, cardId)).length;
    await expect(commitImport(db, "foo,bar\n1,2\n", { accountId: cardId })).rejects.toBeInstanceOf(ImportConfigError);
    expect((await rowsFor(db, cardId)).length).toBe(before);
  });
});
