import { describe, expect, it } from "vitest";
import { groupByDay, pageEnd } from "./group-days";

const row = (date: string, amountUsdCents = 100) => ({ date, amountUsdCents });

describe("groupByDay", () => {
  it("keeps the order and adds up each day, refunds included", () => {
    expect(groupByDay([row("2026-12-16", 4_676), row("2026-12-16", -1_000), row("2026-12-15", 500)]).map((d) => [d.date, d.totalCents, d.rows.length])).toEqual([
      ["2026-12-16", 3_676, 2],
      ["2026-12-15", 500, 1],
    ]);
    expect(groupByDay([])).toEqual([]);
  });
});

describe("pageEnd", () => {
  const days = (...counts: number[]) => counts.flatMap((n, i) => Array.from({ length: n }, () => row(`2026-12-${String(28 - i).padStart(2, "0")}`)));

  it("finishes the day it stops in", () => {
    expect(pageEnd(days(18, 4, 20), 20)).toBe(22);
    expect(pageEnd(days(20, 20), 20)).toBe(20);
  });

  it("shows everything rather than hiding a few rows", () => {
    expect(pageEnd(days(20, 5), 20)).toBe(25);
    expect(pageEnd(days(18, 4, 3), 20)).toBe(25);
    expect(pageEnd(days(3), 20)).toBe(3);
  });
});
