import { describe, expect, it } from "vitest";
import { DETECTION_THRESHOLD, detectPreset, detectPresetInRecords, scorePreset } from "./detect";
import { parseRecords } from "./csv";
import { PRESETS } from "./presets";
import { fixture } from "./__fixtures__/load";

const headerOf = (file: string) => fixture(file).split(/\r?\n/)[0].split(",");

describe("detectPreset", () => {
  it.each([
    ["chase-card.csv", "chase-card"],
    ["chase-checking.csv", "chase-checking"],
    ["td-bank.csv", "td-bank-checking"],
    ["ally.csv", "ally-bank"],
    ["amex.csv", "amex-card"],
    ["capital-one.csv", "capital-one-card"],
    ["discover.csv", "discover-card"],
    ["citi.csv", "citi-card"],
  ])("%s -> %s with high confidence", (file, id) => {
    const d = detectPreset(headerOf(file));
    expect(d.preset?.id).toBe(id);
    expect(d.confidence).toBeGreaterThanOrEqual(DETECTION_THRESHOLD);
    expect(d.ambiguous).toBe(false);
  });

  it("an exact signature scores 1", () => {
    for (const p of PRESETS) expect(scorePreset(p.headerSignature, p)).toBeCloseTo(1, 10);
  });

  it("ignores case, extra whitespace and punctuation in headers", () => {
    const d = detectPreset(["  transaction   DATE ", "post date", "DESCRIPTION", "category", "TYPE", "Amount", "memo"]);
    expect(d.preset?.id).toBe("chase-card");
    expect(detectPreset(["trans date", "post date", "description", "amount", "category"]).preset?.id).toBe("discover-card");
  });

  it("returns no preset for unknown headers", () => {
    for (const headers of [
      ["Foo", "Bar", "Baz"],
      ["Posted", "Payee", "Money"],
      ["Date", "Description", "Amount"], // too generic: could be anything
      [],
    ]) {
      const d = detectPreset(headers);
      expect(d.preset).toBeUndefined();
      expect(d.confidence).toBeLessThan(DETECTION_THRESHOLD);
    }
  });

  it("scores 0 for a preset whose required columns are missing, even with good overlap", () => {
    const chaseCard = PRESETS.find((p) => p.id === "chase-card")!;
    expect(scorePreset(["Post Date", "Description", "Category", "Type", "Amount", "Memo"], chaseCard)).toBe(0);
  });

  it("tolerates extra columns with slightly lower confidence", () => {
    const extra = detectPreset([...headerOf("discover.csv"), "Reward Points", "Notes"]);
    expect(extra.preset?.id).toBe("discover-card");
    expect(extra.confidence).toBeLessThan(1);
  });

  it("reports ambiguity when two presets tie", () => {
    // Date/Description/Debit/Credit fits both TD and Citi equally well.
    const d = detectPreset(["Date", "Description", "Debit", "Credit"]);
    expect(d.preset).toBeDefined();
    expect(d.ambiguous).toBe(true);
    expect(d.candidates.length).toBeGreaterThanOrEqual(2);
  });
});

describe("detectPresetInRecords", () => {
  it("finds the header row below preamble lines", () => {
    const text = ["Account: Fictional Checking", "Exported 01/10/2026", "", fixture("ally.csv")].join("\n");
    const hit = detectPresetInRecords(parseRecords(text, ","));
    expect(hit?.detection.preset?.id).toBe("ally-bank");
    expect(hit?.headerIndex).toBe(2);
  });

  it("returns null when nothing matches", () => {
    expect(detectPresetInRecords(parseRecords("a,b,c\n1,2,3", ","))).toBeNull();
  });
});
