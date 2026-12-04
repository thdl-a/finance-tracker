import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import type { DB } from "@/db/client";
import { closeAllConnections } from "@/db/client";
import { cardProducts, cardPromotions, rewardRules } from "@/db/schema";
import { createProfile, openProfileDb } from "@/profiles";
import { addCreditCard } from "@/services/setup";
import { addRotatingQuarter, setQuarterActivated } from "@/services/rewards";
import { rotatingCalendar, syncRotatingCalendar } from "./rotating";
import type { CalendarQuarter } from "./schema";

let dir: string;
let db: DB;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "finance-rotating-"));
  process.env.DATA_DIR = dir;
  db = (await openProfileDb((await createProfile({ name: "Rotating" })).id)).db;
});
afterAll(async () => {
  await closeAllConnections();
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

const product = async (slug: string) => (await db.select().from(cardProducts).where(eq(cardProducts.slug, slug)))[0];
const q = (over: Partial<CalendarQuarter>): CalendarQuarter => ({
  product: "discover-it-cash-back",
  year: 2030,
  quarter: 1,
  categories: ["gas"],
  activationRetroactive: false,
  confidence: "likely",
  sourceUrl: "https://example.com/calendar",
  ...over,
});

describe("rotating calendar", () => {
  it("bundled calendar parses and is applied on profile open", async () => {
    expect(rotatingCalendar.quarters.length).toBeGreaterThan(0);
    const flex = await product("chase-freedom-flex");
    const rules = await db.select().from(rewardRules).where(and(eq(rewardRules.cardProductId, flex.id), eq(rewardRules.kind, "rotating")));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.source === "catalog")).toBe(true);
  });

  it("new cards get reminders; corrections keep activation; user quarters are left alone", async () => {
    const discover = await product("discover-it-cash-back");
    await syncRotatingCalendar(db, [q({ categories: ["gas", "dining"], activateBy: "2030-03-31" })]);
    const { result: card } = await addCreditCard(db, { cardProductId: discover.id, last4: "4321", balanceCents: 0, creditLimitCents: 100_000, apr: 0.2 });
    const reminders = async () =>
      db.select().from(cardPromotions).where(and(eq(cardPromotions.creditCardId, card.id), eq(cardPromotions.startsOn, "2030-01-01")));
    expect(await reminders()).toHaveLength(2);

    await setQuarterActivated(db, card.id, "2030-01-01", true, "2030-01-05");
    // Issuer corrects the quarter: dining → groceries. Activation carries over to the new category.
    await syncRotatingCalendar(db, [q({ categories: ["gas", "groceries"], activateBy: "2030-03-31" })]);
    const after = await reminders();
    expect(after).toHaveLength(2);
    expect(after.every((p) => p.activated && p.activatedOn === "2030-01-05")).toBe(true);
    const [gas] = await db.select().from(rewardRules).where(and(eq(rewardRules.cardProductId, discover.id), eq(rewardRules.startsOn, "2030-01-01"), eq(rewardRules.category, "gas")));
    expect(gas).toMatchObject({ activateBy: "2030-03-31", activationRetroactive: false });

    // A quarter the user entered is never overwritten by the calendar.
    await addRotatingQuarter(db, { cardProductId: discover.id, year: 2030, quarter: 2, categories: ["amazon"] });
    await syncRotatingCalendar(db, [q({ quarter: 2, categories: ["gas"] })]);
    const q2 = await db.select().from(rewardRules).where(and(eq(rewardRules.cardProductId, discover.id), eq(rewardRules.startsOn, "2030-04-01")));
    expect(q2.map((r) => r.category)).toEqual(["amazon"]);
    expect(q2[0].activationRetroactive).toBe(false); // from the Discover template
  });
});
