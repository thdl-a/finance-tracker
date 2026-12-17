import { describe, expect, it } from "vitest";
import { monthTicks } from "./net-worth-chart";

describe("monthTicks", () => {
  it("names months, without a year while there's only one", () => {
    expect([...monthTicks(["2026-08", "2026-09", "2026-10"]).values()]).toEqual(["Aug", "Sep", "Oct"]);
  });

  it("adds the year at the start and where it changes", () => {
    expect([...monthTicks(["2026-11", "2026-12", "2027-01", "2027-02"]).values()]).toEqual(["Nov 2026", "Dec", "Jan 2027", "Feb"]);
  });

  it("spaces out a long history, still showing each new year", () => {
    const months = Array.from({ length: 24 }, (_, i) => `${2026 + Math.floor((7 + i) / 12)}-${String(((7 + i) % 12) + 1).padStart(2, "0")}`);
    expect([...monthTicks(months)]).toEqual([
      ["2026-08", "Aug 2026"],
      ["2027-01", "Jan 2027"],
      ["2027-06", "Jun"],
      ["2027-11", "Nov"],
      ["2028-04", "Apr 2028"],
    ]);
  });
});
