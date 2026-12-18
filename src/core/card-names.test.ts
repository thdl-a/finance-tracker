import { describe, expect, it } from "vitest";
import { officialNameUnder, productLabel } from "./card-names";

describe("card names", () => {
  it("shows the official name only under a nickname", () => {
    const product = { name: "Chase Freedom Flex" };
    expect(officialNameUnder({ account: { name: "Groceries" }, product })).toBe("Chase Freedom Flex");
    expect(officialNameUnder({ account: { name: "Chase Freedom Flex" }, product })).toBeUndefined();
    expect(officialNameUnder({ account: { name: "Store card" }, product: null })).toBeUndefined();
  });
  it("doesn't repeat the issuer in a dropdown", () => {
    expect(productLabel({ issuer: "Citi", name: "Citi Double Cash Card" })).toBe("Citi Double Cash Card");
    expect(productLabel({ issuer: "Chase", name: "United Explorer Card" })).toBe("Chase — United Explorer Card");
    expect(productLabel({ issuer: "American Express", name: "Blue Cash Everyday Card from American Express" })).toBe("Blue Cash Everyday Card from American Express");
  });
});
