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

    // The reason is shown wherever the bonus is: best card, the card itself, and the Dashboard.
    expect(groceries.quotes.find((q) => q.cardName.includes("Freedom Flex"))!.usedUp).toMatchObject({ usedCents: 150_000, capCents: 150_000, resetsOn: "2027-04-01" });
    const [season] = (await loadDashboard(db, "2027-02-01")).thisQuarter;
    expect(season).toMatchObject({ usedCents: 150_000, capCents: 150_000, resetsOn: "2027-04-01", activated: true, activatedLate: false });
  });

  it("re-adding the same quarter is a no-op", async () => {
    const flex = await product("chase-freedom-flex");
    const before = (await db.select().from(cardPromotions)).length;
    await addRotatingQuarter(db, { cardProductId: flex.id, year: 2027, quarter: 1, categories: ["groceries"] });
    expect((await db.select().from(cardPromotions)).length).toBe(before);
  });

  it("marking a quarter adds the card's missing reminders, and refuses when there's no bonus", async () => {
    const flex = await product("chase-freedom-flex");
    const { result: card } = await addCreditCard(db, { cardProductId: flex.id, last4: "3333", balanceCents: 0, creditLimitCents: 500_000, apr: 0.25 });
    // Lose the card's reminders for Q1 2027 (as when a card's type is changed after the quarter was entered).
    const mine = (await db.select().from(cardPromotions)).filter((p) => p.creditCardId === card.id && p.startsOn === "2027-01-01");
    expect(mine.length).toBeGreaterThan(0);
    for (const p of mine) await db.delete(cardPromotions).where(eq(cardPromotions.id, p.id));

    await setQuarterActivated(db, card.id, "2027-01-01", true, "2026-12-20");
    const after = (await db.select().from(cardPromotions)).filter((p) => p.creditCardId === card.id && p.startsOn === "2027-01-01");
    expect(after).toHaveLength(mine.length);
    expect(after.every((p) => p.activated && p.activatedOn === "2026-12-20")).toBe(true);

    await expect(setQuarterActivated(db, card.id, "2030-01-01", true)).rejects.toThrow(/no bonus/);
  });

  it("rejects products without a rotating program", async () => {
    const dc = await product("citi-double-cash");
    await expect(addRotatingQuarter(db, { cardProductId: dc.id, year: 2027, quarter: 1, categories: ["gas"] })).rejects.toThrow(/rotating/);
  });
});
