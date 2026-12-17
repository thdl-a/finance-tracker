import { describe, expect, it } from "vitest";
import { bestCardsFor, capUsageOf, categoryPhrase, isLateActivation, quoteContext, quoteCard, rewardState, splitBestCards, type CardForRewards } from "./rewards";

const groceriesQ4 = { id: 10, kind: "rotating" as const, category: "groceries", rate: 0.05, capCents: 150_000, capPeriod: "quarter" as const, capGroup: "q4", startsOn: "2026-10-01", endsOn: "2026-12-31", requiresActivation: true };
const flex: CardForRewards = {
  id: 1,
  name: "Flex",
  baseRate: 0.01,
  centsPerPoint: 1,
  activatedRuleIds: new Set([10, 11]),
  rules: [groceriesQ4, { ...groceriesQ4, id: 11, category: "dining" }, { ...groceriesQ4, id: 12, capGroup: "q1", startsOn: "2027-01-01", endsOn: "2027-03-31" }],
};
const flat: CardForRewards = { id: 2, name: "Flat", baseRate: 0.02, centsPerPoint: 1, rules: [] };
const spend = [{ date: "2026-11-01", amountUsdCents: 151_463, category: "groceries", cardId: 1 }];
const ctx = quoteContext(rewardState([flex, flat], spend));

describe("a capped bonus that's used up", () => {
  it("says how much is used and when the cap starts over, shared by the quarter's categories", () => {
    const full = { usedCents: 150_000, capCents: 150_000, resetsOn: "2027-01-01" };
    expect(capUsageOf(flex.rules[0], "2026-12-17", ctx.spent)).toEqual(full);
    expect(capUsageOf(flex.rules[1], "2026-12-17", ctx.spent)).toEqual(full);
    expect(capUsageOf({ id: 1, category: "gas", rate: 0.03 }, "2026-12-17", ctx.spent)).toBeNull();
  });
  it("starts over with each kind of period", () => {
    const at = (capPeriod: "month" | "year" | "billing_cycle", day?: number) => capUsageOf({ id: 1, category: "gas", rate: 0.05, capCents: 1, capPeriod }, "2026-12-17", undefined, day)!.resetsOn;
    expect(at("month")).toBe("2027-01-01");
    expect(at("year")).toBe("2027-01-01");
    expect(at("billing_cycle", 22)).toBe("2026-12-23");
    expect(at("billing_cycle", 15)).toBe("2027-01-16");
    expect(at("billing_cycle")).toBe("2027-01-01");
  });
  it("the card that lost the category carries the reason, and comes back only where the next quarter has it", () => {
    const groceries = bestCardsFor([flex, flat], "groceries", "2026-12-17", ctx);
    expect(groceries[0].cardName).toBe("Flat");
    expect(groceries[1].usedUp).toMatchObject({ ruleId: 10, valueRate: 0.05, usedCents: 150_000, capCents: 150_000, backOn: "2027-01-01" });
    expect(quoteCard(flex, "dining", "2026-12-17", ctx).usedUp).toMatchObject({ resetsOn: "2027-01-01", backOn: null });
    expect(quoteCard(flex, "gas", "2026-12-17", ctx).usedUp).toBeUndefined();
  });
});

describe("splitBestCards", () => {
  const rows = (cards: CardForRewards[], keys: string[]) => splitBestCards(keys.map((category) => ({ category, quotes: bestCardsFor(cards, category, "2026-12-17", ctx) })));
  it("keeps categories with something to say, and folds the rest into the everyday card", () => {
    const s = rows([flex, flat], ["groceries", "gas", "travel", "other"]);
    expect(s.exceptions.map((r) => [r.category, r.best.cardName, r.spent?.cardName])).toEqual([["groceries", "Flat", "Flex"]]);
    expect(s.rest).toMatchObject({ best: { cardName: "Flat", valueRate: 0.02 }, categories: ["gas", "travel", "other"] });
    expect(s.rows).toHaveLength(4);
  });
  it("a bonus waiting to be turned on is an exception too", () => {
    const off = { ...flex, activatedRuleIds: new Set<number>() };
    const unspent = ["dining", "other"].map((category) => ({ category, quotes: bestCardsFor([off, flat], category, "2026-12-17") }));
    expect(splitBestCards(unspent).exceptions.map((r) => r.nudge?.cardName)).toEqual(["Flex"]);
  });
  it("without an everyday card everything is listed", () => {
    expect(rows([], ["gas", "other"])).toEqual({ rows: [], exceptions: [], rest: null });
  });
});

it("phrases categories naturally", () => {
  expect(categoryPhrase("drugstore")).toBe("at drugstores");
  expect(categoryPhrase("travel")).toBe("on travel");
  expect(categoryPhrase("merchant:chase_travel")).toBe("with Chase Travel");
});

it("an activation after the deadline is late; on the day, or with no deadline, it isn't", () => {
  expect(isLateActivation("2026-12-17", "2026-12-14")).toBe(true);
  expect(isLateActivation("2026-12-14", "2026-12-14")).toBe(false);
  expect(isLateActivation("2026-12-17", null)).toBe(false);
  expect(isLateActivation(null, "2026-12-14")).toBe(false);
});
