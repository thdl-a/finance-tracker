import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { closeAllConnections, type DB } from "@/db/client";
import { listBatches, revertBatch } from "@/db/history";
import { cardProducts, rewardRules } from "@/db/schema";
import { syncCatalog } from "@/catalog/sync";
import { createProfile, openProfileDb } from "@/profiles";
import { CardProductError, findProductBySlug, saveDraftAsProduct } from "./card-products";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-card-products-"));
  process.env.DATA_DIR = dir;
  const p = await createProfile({ name: "Cards" });
  db = (await openProfileDb(p.id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const draft = (over: Record<string, unknown> = {}) => ({
  slug: "test-rewards-visa",
  issuer: "Test Bank",
  name: "Test Rewards Visa",
  network: "visa",
  annualFeeCents: 9500,
  rewardCurrency: "points",
  centsPerPoint: 1.5,
  baseRate: 0.01,
  rules: [
    { kind: "fixed", category: "dining", rate: 0.03, capCents: 100000, capPeriod: "year", notes: "Restaurants" },
    { kind: "top_category", category: "top_eligible", eligibleCategories: ["gas", "groceries"], rate: 0.04, capCents: 50000, capPeriod: "billing_cycle" },
  ],
  introOffers: [{ kind: "intro_apr", promoApr: 0, months: 12 }],
  openToNewApplicants: true,
  sourceUrl: "https://www.testbank.example/cards/rewards",
  verifiedAt: "2026-12-04",
  confidence: "verified",
  notes: "from a lookup",
  ...over,
});

describe("saveDraftAsProduct", () => {
  it("writes the product and its rules in one undoable batch", async () => {
    const before = (await listBatches(db)).length;
    const saved = await saveDraftAsProduct(db, draft());

    expect(saved).toMatchObject({ created: true, rulesWritten: 2 });
    const [product] = await db.select().from(cardProducts).where(eq(cardProducts.slug, "test-rewards-visa"));
    expect(product).toMatchObject({ source: "ai", name: "Test Rewards Visa", annualFeeCents: 9500, confidence: "verified", verifiedAt: "2026-12-04" });
    expect(product.introOffers).toEqual([{ kind: "intro_apr", promoApr: 0, months: 12 }]);
    const rules = await db.select().from(rewardRules).where(eq(rewardRules.cardProductId, product.id));
    expect(rules).toHaveLength(2);
    expect(rules.every((r) => r.source === "ai")).toBe(true);
    expect(rules.find((r) => r.kind === "top_category")?.eligibleCategories).toEqual(["gas", "groceries"]);

    // exactly one new batch holding all 3 rows, labeled for History
    const batches = await listBatches(db);
    expect(batches).toHaveLength(before + 1);
    expect(batches[0].label).toBe("Added card product: Test Rewards Visa (AI lookup)");
    expect(batches[0].changeCount).toBe(3);
    expect(saved.batchId).toBe(batches[0].id);

    // undo removes the product and its rules together; redo restores them
    expect((await revertBatch(db, saved.batchId)).ok).toBe(true);
    expect(await findProductBySlug(db, "test-rewards-visa")).toBeNull();
    expect(await db.select().from(rewardRules).where(eq(rewardRules.cardProductId, product.id))).toHaveLength(0);
    const redo = await listBatches(db);
    expect((await revertBatch(db, redo[0].id)).ok).toBe(true);
    expect(await findProductBySlug(db, "test-rewards-visa")).not.toBeNull();
  });

  it("updates an existing slug in place, replacing its fixed rules but keeping rotating-quarter rules", async () => {
    const existing = (await findProductBySlug(db, "test-rewards-visa"))!;
    await db.insert(rewardRules).values({ cardProductId: existing.id, kind: "rotating", category: "gas", rate: 0.05, startsOn: "2026-10-01", endsOn: "2026-12-31", source: "manual" });

    const saved = await saveDraftAsProduct(db, draft({ name: "Test Rewards Visa Signature", annualFeeCents: 0, rules: [{ kind: "fixed", category: "groceries", rate: 0.02 }] }));
    expect(saved).toMatchObject({ created: false, productId: existing.id, rulesWritten: 1 });

    const [product] = await db.select().from(cardProducts).where(eq(cardProducts.id, existing.id));
    expect(product).toMatchObject({ name: "Test Rewards Visa Signature", annualFeeCents: 0, source: "ai" });
    const rules = await db.select().from(rewardRules).where(eq(rewardRules.cardProductId, existing.id));
    expect(rules.map((r) => `${r.kind}:${r.category}`).sort()).toEqual(["fixed:groceries", "rotating:gas"]);
    expect((await listBatches(db))[0].label).toBe("Updated card product: Test Rewards Visa Signature (AI lookup)");
  });

  it("saves manual drafts without a source URL and labels them manual", async () => {
    const saved = await saveDraftAsProduct(
      db,
      draft({ slug: "my-store-card", name: "My Store Card", sourceUrl: "", confidence: "uncertain", verifiedAt: null, introOffers: undefined, rules: [] }),
      { source: "manual" },
    );
    const [product] = await db.select().from(cardProducts).where(eq(cardProducts.id, saved.productId));
    expect(product).toMatchObject({ source: "manual", sourceUrl: null, confidence: "uncertain", verifiedAt: null });
    expect((await listBatches(db))[0].label).toBe("Added card product: My Store Card (manual entry)");
  });

  it("rejects invalid drafts and writes nothing", async () => {
    const before = (await listBatches(db)).length;
    await expect(saveDraftAsProduct(db, draft({ baseRate: 3 }))).rejects.toBeInstanceOf(CardProductError);
    await expect(saveDraftAsProduct(db, draft({ sourceUrl: "", confidence: "verified" }))).rejects.toThrow(/invalid/);
    expect(await listBatches(db)).toHaveLength(before);
  });

  it("is not overwritten by catalog sync once the user owns the product", async () => {
    await saveDraftAsProduct(db, draft({ slug: "chase-freedom-flex", name: "My Edited Freedom Flex", issuer: "Chase", rules: [{ kind: "fixed", category: "dining", rate: 0.03 }] }));
    await syncCatalog(db);
    const [p] = await db.select().from(cardProducts).where(eq(cardProducts.slug, "chase-freedom-flex"));
    expect(p).toMatchObject({ name: "My Edited Freedom Flex", source: "ai" });
    // Rotating quarters from the shared calendar still apply; the product's own rules are untouched.
    const rules = await db.select().from(rewardRules).where(eq(rewardRules.cardProductId, p.id));
    expect(rules.filter((r) => r.kind !== "rotating")).toHaveLength(1);
  });
});
