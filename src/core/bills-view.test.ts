import { describe, expect, it } from "vitest";
import { billGroups, type BillLine } from "./bills-view";

const bill = (id: number, name: string, dueOn: string | null, category = "utilities", amountCents: number | null = 1000): BillLine => ({ id, name, dueOn, category, amountCents, frequency: "monthly" });

describe("bill groups", () => {
  const bills = [bill(1, "Water", "2026-12-28"), bill(2, "Power", "2026-12-20"), bill(3, "Gym", "2027-01-05", "health", 4000), bill(4, "Gas", null, "utilities", null)];

  it("groups by when each is due, soonest first", () => {
    const g = billGroups(bills, "date", "2026-12-17");
    expect(g.map((x) => [x.label, x.items.map((b) => b.name), x.totalCents])).toEqual([
      ["Due in the next 7 days", ["Power"], 1000],
      ["Later this month", ["Water"], 1000],
      ["After this month", ["Gym"], 4000],
      ["No date yet", ["Gas"], 0],
    ]);
  });

  it("groups by type, biggest monthly cost first", () => {
    const g = billGroups(bills, "type", "2026-12-17");
    expect(g.map((x) => [x.key, x.totalCents, x.perMonth])).toEqual([
      ["health", 4000, true],
      ["utilities", 2000, true],
    ]);
  });
});
