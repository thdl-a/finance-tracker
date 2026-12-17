import { describe, expect, it } from "vitest";
import { activeHref } from "./nav-items";

describe("activeHref", () => {
  it("finds the section a page belongs to", () => {
    expect(activeHref("/")).toBe("/");
    expect(activeHref("/bills")).toBe("/bills");
    expect(activeHref("/cards/lookup")).toBe("/cards");
  });

  it("keeps Spending lit on the pages inside it", () => {
    expect(activeHref("/import")).toBe("/expenses");
    expect(activeHref("/currency")).toBe("/expenses");
  });

  it("lights nothing on a page that isn't in the menu", () => {
    expect(activeHref("/no-such-page")).toBeUndefined();
    expect(activeHref("/billsx")).toBeUndefined();
  });
});
