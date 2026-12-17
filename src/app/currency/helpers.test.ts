import { describe, expect, it } from "vitest";
import { convert } from "@/core/fx";
import { buildRateTable, convertAmount, formatAsOf, formatRate, lastDays, parseAmount, providerLabel, trendSummary } from "./helpers";

const rates = { USD: 1, CAD: 1.35, GBP: 0.8, EUR: 0.9 };

describe("parseAmount", () => {
  it("parses valid input", () => {
    expect(parseAmount("1,234.56")).toBe(123456);
    expect(parseAmount("$10")).toBe(1000);
  });
  it("rejects empty, garbage, negative", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
  });
});

describe("convertAmount", () => {
  it("matches core convert", () => {
    expect(convertAmount("100", "USD", "CAD", rates)?.cents).toBe(convert(10000, "USD", "CAD", rates));
    expect(convertAmount("12.34", "GBP", "EUR", rates)?.cents).toBe(convert(1234, "GBP", "EUR", rates));
  });
  it("returns null for bad input or missing rate", () => {
    expect(convertAmount("x", "USD", "CAD", rates)).toBeNull();
    expect(convertAmount("1", "USD", "CAD", { ...rates, CAD: 0 })).toBeNull();
  });
});

describe("buildRateTable", () => {
  it("builds a 4x4 matrix with empty diagonal", () => {
    const t = buildRateTable(rates);
    expect(t.rows).toHaveLength(4);
    expect(t.rows[0].cells[0]).toBeNull();
    expect(t.rows[0].cells[1]).toBeCloseTo(1.35);
    expect(t.rows[1].cells[0]).toBeCloseTo(1 / 1.35);
  });
});

describe("formatting", () => {
  it("formats rates", () => {
    expect(formatRate(1.35)).toBe("1.3500");
    expect(formatRate(150.1234)).toBe("150.12");
    expect(formatRate(NaN)).toBe("–");
  });
  it("formats asOf in UTC", () => {
    expect(formatAsOf("2026-12-04T14:00:00Z", "America/New_York")).toBe("Dec 4, 2026 · 9:00 AM");
    expect(formatAsOf("garbage")).toBe("garbage");
  });
  it("labels providers", () => {
    expect(providerLabel("frankfurter")).toBe("Frankfurter");
    expect(providerLabel("custom")).toBe("custom");
  });
});

describe("lastDays", () => {
  it("trims to the window", () => {
    const pts = ["2026-01-01", "2026-02-01", "2026-02-20", "2026-03-01"].map((date) => ({ date, rate: 1 }));
    expect(lastDays(pts, 30).map((p) => p.date)).toEqual(["2026-02-01", "2026-02-20", "2026-03-01"]);
    expect(lastDays([], 30)).toEqual([]);
  });
});

describe("trendSummary", () => {
  it("describes the change, low and high", () => {
    const pts = [
      { date: "2026-11-01", rate: 1.35 },
      { date: "2026-11-09", rate: 1.34 },
      { date: "2026-12-01", rate: 1.38 },
      { date: "2026-12-04", rate: 1.37 },
    ];
    expect(trendSummary(pts, "CAD", 30)).toBe(
      "Over the last 30 days, 1 US dollar went from 1.3500 to 1.3700 CAD (up 1.5%). Low 1.3400 on Nov 9, high 1.3800 on Dec 1.",
    );
  });
  it("says when it barely moved, and when there is no history", () => {
    expect(trendSummary([{ date: "2026-12-01", rate: 0.9 }, { date: "2026-12-02", rate: 0.90001 }], "EUR", 30)).toContain("(about the same)");
    expect(trendSummary([], "GBP", 90)).toBe("No rate history available for GBP right now.");
  });
});
