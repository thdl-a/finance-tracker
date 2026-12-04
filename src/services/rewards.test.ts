import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { cardProducts, cardPromotions, transactions } from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { addAccount, addCreditCard } from "./setup";
import { addRotatingQuarter, loadRewards, rotatingPrograms, setQuarterActivated } from "./rewards";
import { loadDashboard } from "./dashboard";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-rewards-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Rewards" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const product = async (slug: string) => (await db.select().from(cardProducts).where(eq(cardProducts.slug, slug)))[0];

describe("rewards service", () => {
  it("rotating quarter: add, nudge, activate, then win the category", async () => {
    const flex = await product("chase-freedom-flex");
    const dc = await product("citi-double-cash");
    const { result: flexCard } = await addCreditCard(db, { cardProductId: flex.id, last4: "1111", balanceCents: 0, creditLimitCents: 500_000, apr: 0.25 });
    await addCreditCard(db, { cardProductId: dc.id, last4: "2222", balanceCents: 0, creditLimitCents: 500_000, apr: 0.25 });
    await addAccount(db, { name: "Checking", type: "checking", balanceCents: 1000 });

    await addRotatingQuarter(db, { cardProductId: flex.id, year: 2027, quarter: 1, categories: ["groceries", "streaming"] });
    let data = await loadRewards(db, "2027-02-01");
    expect(rotatingPrograms(data)).toHaveLength(1);
    let groceries = data.bestByCategory.find((b) => b.category === "groceries")!;
    expect(groceries.quotes[0].cardName).toContain("Double Cash"); // not activated yet
    expect(groceries.quotes.some((q) => q.needsActivation)).toBe(true);

    const dash = await loadDashboard(db, "2027-01-02");
    expect(dash.alerts.some((a) => a.kind === "activation")).toBe(true);

    await setQuarterActivated(db, flexCard.id, "2027-01-01", true);
    data = await loadRewards(db, "2027-02-01");
    groceries = data.bestByCategory.find((b) => b.category === "groceries")!;
    expect(groceries.quotes[0].cardName).toContain("Freedom Flex");
    expect(groceries.quotes[0].valueRate).toBe(0.05);

    // Spend the shared $1,500 quarterly cap on streaming → groceries falls back too.
    await db.insert(transactions).values({
      date: "2027-01-10",
      amountCents: 150_000,
      amountUsdCents: 150_000,
      category: "streaming",
      accountId: flexCard.accountId,
    });
    data = await loadRewards(db, "2027-02-01");
    groceries = data.bestByCategory.find((b) => b.category === "groceries")!;
    expect(groceries.quotes[0].cardName).toContain("Double Cash");
    expect(data.earnedYtd.get(flexCard.id)).toBe(7_500);
  });

  it("re-adding the same quarter is a no-op", async () => {
    const flex = await product("chase-freedom-flex");
    const before = (await db.select().from(cardPromotions)).length;
    await addRotatingQuarter(db, { cardProductId: flex.id, year: 2027, quarter: 1, categories: ["groceries"] });
    expect((await db.select().from(cardPromotions)).length).toBe(before);
  });

  it("rejects products without a rotating program", async () => {
    const dc = await product("citi-double-cash");
    await expect(addRotatingQuarter(db, { cardProductId: dc.id, year: 2027, quarter: 1, categories: ["gas"] })).rejects.toThrow(/rotating/);
  });
});
