import { describe, expect, it } from "vitest";
import { analyzeSpending, fullMonths, percentile, suggestFor, type AnalysisTxn } from "./spending-analysis";
import { guessMerchantCategory } from "./merchant-categories";

let nextId = 1;
const t = (date: string, cents: number, merchant: string, over: Partial<AnalysisTxn> = {}): AnalysisTxn => ({
  id: nextId++,
  date,
  amountCents: cents,
  merchant,
  description: merchant,
  category: "other",
  isTransfer: false,
  ...over,
});
/** Something on the first and last day of each month, so Sep–Nov are full months. */
const edges = (months: string[]) => months.flatMap((m) => [t(`${m}-01`, -1, "INTEREST"), t(`${m}-28`, -1, "INTEREST")]);
const TODAY = "2026-12-07";
const row = (a: ReturnType<typeof analyzeSpending>, cat: string) => a.rows.find((r) => r.category === cat);

describe("guessMerchantCategory", () => {
  it("reads the merchant out of a bank description, whole words only", () => {
    expect(guessMerchantCategory("POS DEBIT KROGER #123 CINCINNATI OH")).toBe("groceries");
    expect(guessMerchantCategory("DOORDASH*CHIPOTLE")).toBe("dining");
    expect(guessMerchantCategory("UBER *EATS PENDING")).toBe("dining");
    expect(guessMerchantCategory("UBER *TRIP")).toBe("transit");
    expect(guessMerchantCategory("SHELL OIL 57444")).toBe("gas");
    expect(guessMerchantCategory("ZELLE TO JANE DOE")).toBe("p2p");
    expect(guessMerchantCategory("ATM WITHDRAWAL 1234 MAIN ST")).toBe("cash");
    expect(guessMerchantCategory("NETFLIX.COM")).toBe("streaming");
    expect(guessMerchantCategory("BPX SOLUTIONS")).toBe("other");
    expect(guessMerchantCategory("")).toBe("other");
  });
});

describe("fullMonths", () => {
  it("keeps calendar months the file fully covers, never the current one, at most 6", () => {
    expect(fullMonths(["2026-09-15", "2026-12-05"], TODAY)).toEqual(["2026-10", "2026-11"]);
    // A few quiet days at either end still count as covered.
    expect(fullMonths(["2026-09-03", "2026-11-27"], TODAY)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(fullMonths(["2025-01-01", "2026-12-01"], TODAY)).toHaveLength(6);
    expect(fullMonths([], TODAY)).toEqual([]);
  });
});

describe("suggestFor", () => {
  it("plans a steady category at its typical month", () => {
    expect(suggestFor([44_000, 45_000, 46_000])).toEqual({ typicalCents: 45_000, suggestedCents: 45_000, trend: "steady" });
  });
  it("plans a swingy one higher: halfway to the top month with 3 months", () => {
    const s = suggestFor([18_000, 12_000, 29_000]);
    expect(s).toMatchObject({ typicalCents: 18_000, trend: "swings" });
    expect(s.suggestedCents).toBe(23_500);
  });
  it("uses about the 2nd-highest month with 6", () => {
    expect(percentile([10, 20, 30, 40, 50, 60], 0.75)).toBe(48);
  });
  it("follows a rising category up to its latest month", () => {
    expect(suggestFor([30_000, 38_000, 45_000])).toMatchObject({ trend: "rising", suggestedCents: 45_000 });
    expect(suggestFor([45_000, 38_000, 30_000]).trend).toBe("falling");
    expect(suggestFor([45_000, 38_000, 30_000]).suggestedCents).toBeGreaterThanOrEqual(38_000);
  });
});

describe("analyzeSpending", () => {
  const months = ["2026-09", "2026-10", "2026-11"];
  const base = () => [
    ...edges(months),
    ...months.map((m, i) => t(`${m}-10`, [44_000, 45_000, 46_000][i], "KROGER #12")),
    t("2026-09-12", 2_000, "STARBUCKS"),
    t("2026-11-12", 2_400, "STARBUCKS"),
    t("2026-10-12", 64_000, "BEST BUY 00123"),
    t("2026-10-14", 3_000, "BEST BUY 00123"),
    t("2026-11-02", 150_000, "ZELLE TO LANDLORD"),
    t("2026-11-03", 50_000, "CHASE CREDIT CRD AUTOPAY", { isTransfer: true }),
    t("2026-11-04", -250_000, "ACME PAYROLL"),
    t("2026-11-05", 1_599, "NETFLIX.COM"),
    t("2026-11-06", 31_500, "NELNET LOAN PAYMENT"),
    t("2026-12-02", 90_000, "KROGER #12"),
  ];

  it("counts full months only, by category, leaving out transfers, pay, bills and payments", () => {
    const a = analyzeSpending(base(), { today: TODAY, billNames: ["Netflix"], payeeNames: ["Nelnet"], fixedPaymentsCents: [150_000] });
    expect(a.months).toEqual(months);
    expect(a.early).toBe(false);
    expect(row(a, "groceries")).toMatchObject({ monthly: [44_000, 45_000, 46_000], typicalCents: 45_000, plannedCents: 45_000 });
    expect(a.leftOut).toMatchObject({ transfers: 1, bills: 1, payments: 2 });
    // December isn't a full month yet.
    expect(row(a, "groceries")!.maxCents).toBe(46_000);
  });

  it("flags a big purchase that doesn't repeat, and moves it to Irregular once confirmed", () => {
    const txns = base();
    const best = txns.find((x) => x.amountCents === 64_000)!;
    const a = analyzeSpending(txns, { today: TODAY });
    expect(a.pending.map((p) => p.merchant)).toEqual(["ZELLE TO LANDLORD", "BEST BUY 00123"]); // biggest first
    const b = analyzeSpending(txns, { today: TODAY, oneOffs: { [best.id]: "one_off" } });
    expect(b.irregular.items.map((i) => i.id)).toEqual([best.id]);
    expect(b.irregular.suggestedCents).toBe(21_500); // $640 ÷ 3, up to $5
    expect(b.pending.map((p) => p.id)).not.toContain(best.id);
    const c = analyzeSpending(txns, { today: TODAY, oneOffs: { [best.id]: "normal" } });
    expect(c.pending.map((p) => p.id)).not.toContain(best.id);
    expect(c.irregular.items).toEqual([]);
  });

  it("follows your merchant rules and your own amounts", () => {
    const a = analyzeSpending(base(), {
      today: TODAY,
      merchantRules: { "zelle to landlord": "not_spending", starbucks: "groceries" },
      overrides: { groceries: 50_000 },
    });
    expect(a.leftOut.notSpending).toBe(1);
    expect(row(a, "p2p")).toBeUndefined();
    expect(row(a, "groceries")).toMatchObject({ plannedCents: 50_000, overridden: true });
    expect(row(a, "groceries")!.merchants.map((m) => m.key)).toContain("starbucks");
  });

  it("folds small categories into Everything else and adds up the total", () => {
    const a = analyzeSpending(base(), { today: TODAY, merchantRules: { "zelle to landlord": "not_spending" } });
    // Starbucks: $20, $0, $24 → under $15 typical? median $20 stays; a $3 category folds.
    const b = analyzeSpending([...base(), t("2026-10-20", 300, "PARKMOBILE")], { today: TODAY });
    expect(row(b, "transit")).toBeUndefined();
    expect(row(b, "other")!.merchants.map((m) => m.key)).toContain("parkmobile");
    expect(a.totalCents).toBe(a.rows.reduce((s, r) => s + r.plannedCents, 0) + a.irregular.plannedCents);
  });

  it("is an early estimate with fewer than 3 full months, and empty with none", () => {
    expect(analyzeSpending([...edges(["2026-11"]), t("2026-11-10", 5_000, "ALDI")], { today: TODAY }).early).toBe(true);
    expect(analyzeSpending([t("2026-12-01", 5_000, "ALDI")], { today: TODAY })).toMatchObject({ months: [], rows: [], totalCents: 0 });
  });
});
