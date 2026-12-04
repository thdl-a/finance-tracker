import { describe, expect, it } from "vitest";
import { assignExternalIds, externalIdFor, normalizeDescription } from "./dedupe";
import { importCsv } from "./index";
import { fixture } from "./__fixtures__/load";

const HEADER = "Trans. Date,Post Date,Description,Amount,Category";
const imp = (lines: string[], accountKey = "acct-1") =>
  importCsv([HEADER, ...lines].join("\n"), { accountKey, presetId: "discover-card" });

describe("errors are collected per row without aborting", () => {
  const text = [
    HEADER,
    "01/05/2026,01/06/2026,GOOD ONE,10.00,Restaurants",
    "02/30/2026,01/06/2026,IMPOSSIBLE DATE,10.00,Restaurants",
    "01/07/2026,01/08/2026,BAD AMOUNT,ten dollars,Restaurants",
    "01/08/2026,01/09/2026,TOO SHORT",
    "01/09/2026,01/10/2026,TOO LONG,1.00,Restaurants,extra,stuff",
    ",01/10/2026,NO DATE,1.00,Restaurants",
    "01/10/2026,01/11/2026,EMPTY AMOUNT,,Restaurants",
    "01/11/2026,01/12/2026,GOOD TWO,5.25,Supermarkets",
  ].join("\n");
  const r = importCsv(text, { accountKey: "a", presetId: "discover-card" });

  it("keeps the good rows", () => {
    expect(r.transactions.map((t) => t.merchant)).toEqual(["GOOD ONE", "GOOD TWO"]);
  });

  it("reports each bad row with its line number, reason and raw values", () => {
    expect(r.errors.map((e) => [e.rowNumber, e.reason])).toEqual([
      [3, 'Invalid date "02/30/2026"'],
      [4, 'Invalid amount "ten dollars"'],
      [5, "Row has 3 fields, expected 5"],
      [6, "Row has 7 fields, expected 5"],
      [7, "Missing date"],
      [8, 'Missing amount in "Amount"'],
    ]);
    expect(r.errors[0].raw).toMatchObject({ Description: "IMPOSSIBLE DATE", Amount: "10.00" });
    expect(r.errors[2].raw).toEqual({ "Trans. Date": "01/08/2026", "Post Date": "01/09/2026", Description: "TOO SHORT" });
  });

  it("stats add up", () => {
    expect(r.stats).toEqual({ total: 8, imported: 2, skipped: 6, duplicatesInFile: 0 });
  });

  it("an unterminated quote is reported on its row", () => {
    const bad = importCsv(`${HEADER}\n01/05/2026,01/06/2026,OK,1.00,Restaurants\n01/06/2026,01/07/2026,"oops,2.00,Restaurants`, {
      accountKey: "a",
      presetId: "discover-card",
    });
    expect(bad.transactions).toHaveLength(1);
    expect(bad.errors).toHaveLength(1);
    expect(bad.errors[0]).toMatchObject({ rowNumber: 3 });
    expect(bad.errors[0].reason).toMatch(/Unterminated/);
  });
});

describe("file-format edge cases through importCsv", () => {
  const body = fixture("discover.csv");

  it("gives identical results for LF, CRLF, CR, BOM and trailing blank lines", () => {
    const base = importCsv(body, { accountKey: "a" });
    const variants = [
      body.replace(/\n/g, "\r\n"),
      body.replace(/\n/g, "\r"),
      "﻿" + body,
      body + "\n\n\n",
    ];
    for (const v of variants) {
      const r = importCsv(v, { accountKey: "a" });
      expect(r.transactions.map((t) => t.externalId)).toEqual(base.transactions.map((t) => t.externalId));
      expect(r.errors).toEqual([]);
    }
  });

  it("handles semicolon and tab delimited exports", () => {
    const semi = importCsv(body.replace(/,/g, ";"), { accountKey: "a" });
    const tab = importCsv(body.replace(/,/g, "\t"), { accountKey: "a" });
    expect(semi.preset).toBe("discover-card");
    expect(tab.preset).toBe("discover-card");
    expect(semi.transactions.map((t) => t.amountCents)).toEqual([5430, 1275, -1275, -30000]);
    expect(tab.transactions.map((t) => t.amountCents)).toEqual([5430, 1275, -1275, -30000]);
  });

  it("skips preamble lines before a preset header and reports true line numbers", () => {
    const text = `Account Name: Sample Card\nDownloaded: 01/10/2026\n\n${body}`;
    const r = importCsv(text, { accountKey: "a" });
    expect(r.preset).toBe("discover-card");
    expect(r.transactions).toHaveLength(4);
    expect(r.transactions[0].rowNumber).toBe(5);
    expect(r.stats.total).toBe(4);
  });

  it("handles quoted descriptions containing commas and quotes", () => {
    const r = imp(['01/05/2026,01/06/2026,"SAMPLE ""BEST"" BAGELS, INC",8.00,Restaurants']);
    expect(r.transactions[0].description).toBe('SAMPLE "BEST" BAGELS, INC');
  });

  it("flags impossible calendar dates as row errors", () => {
    const r = imp(["02/29/2027,02/29/2027,LEAP LIE,1.00,Restaurants"]);
    expect(r.transactions).toEqual([]);
    expect(r.errors[0].reason).toMatch(/Invalid date/);
  });
});

describe("externalId stability and de-duplication", () => {
  it("is a sha256 hex of the documented pipe-joined fields", () => {
    const id = externalIdFor({
      accountKey: "acct-1",
      date: "2026-01-05",
      amountCents: 450,
      description: "  Fictional   Coffee ",
      occurrenceIndex: 0,
    });
    expect(id).toMatch(/^[0-9a-f]{64}$/);
    expect(id).toBe(
      externalIdFor({ accountKey: "acct-1", date: "2026-01-05", amountCents: 450, description: "fictional coffee", occurrenceIndex: 0 }),
    );
    expect(normalizeDescription("  A   B ")).toBe("a b");
  });

  it("re-importing the same file yields the same ids", () => {
    const a = importCsv(fixture("chase-card.csv"), { accountKey: "acct-1" });
    const b = importCsv(fixture("chase-card.csv"), { accountKey: "acct-1" });
    expect(a.transactions.map((t) => t.externalId)).toEqual(b.transactions.map((t) => t.externalId));
    expect(new Set(a.transactions.map((t) => t.externalId)).size).toBe(a.transactions.length);
  });

  it("different accounts get different ids for the same rows", () => {
    const a = importCsv(fixture("chase-card.csv"), { accountKey: "acct-1" });
    const b = importCsv(fixture("chase-card.csv"), { accountKey: "acct-2" });
    expect(a.transactions[0].externalId).not.toBe(b.transactions[0].externalId);
  });

  it("disambiguates genuinely identical rows within a file (two $5 coffees the same day)", () => {
    const line = "01/05/2026,01/06/2026,FICTIONAL COFFEE,5.00,Restaurants";
    const r = imp([line, line, line]);
    const ids = r.transactions.map((t) => t.externalId);
    expect(r.transactions).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(r.stats.duplicatesInFile).toBe(2);
    // Same file again: same three ids.
    expect(imp([line, line, line]).transactions.map((t) => t.externalId)).toEqual(ids);
  });

  it("does not collapse rows that differ only in amount, date or description", () => {
    const r = imp([
      "01/05/2026,01/06/2026,FICTIONAL COFFEE,5.00,Restaurants",
      "01/05/2026,01/06/2026,FICTIONAL COFFEE,5.01,Restaurants",
      "01/06/2026,01/07/2026,FICTIONAL COFFEE,5.00,Restaurants",
      "01/05/2026,01/06/2026,OTHER COFFEE,5.00,Restaurants",
    ]);
    expect(new Set(r.transactions.map((t) => t.externalId)).size).toBe(4);
    expect(r.stats.duplicatesInFile).toBe(0);
  });

  it("overlapping exports produce the same ids for the shared rows", () => {
    const march = "03/01/2026,03/02/2026,SAMPLE BAKERY,4.00,Restaurants";
    const coffee = "03/02/2026,03/03/2026,FICTIONAL COFFEE,5.00,Restaurants";
    const april = "04/01/2026,04/02/2026,PRETEND MARKET,20.00,Supermarkets";
    const may = "05/01/2026,05/02/2026,SAMPLE BURGERS,11.00,Restaurants";
    const first = imp([march, coffee, coffee, april]);
    const second = imp([coffee, coffee, april, may]); // overlaps on the coffees and April
    const byRow = (res: typeof first) => new Map(res.transactions.map((t) => [`${t.date}|${t.description}|${t.externalId}`, t]));
    const a = new Set(byRow(first).keys());
    const shared = [...byRow(second).keys()].filter((k) => a.has(k));
    expect(shared).toHaveLength(3); // both coffees + April
    expect(second.transactions.map((t) => t.externalId).slice(0, 3)).toEqual(first.transactions.map((t) => t.externalId).slice(1, 4));
  });

  it("ids are independent of merchant cleanup and category mapping (hash uses the raw description)", () => {
    const a = imp(["01/05/2026,01/06/2026,STORE #1,5.00,Restaurants"]);
    const b = imp(["01/05/2026,01/06/2026,STORE #1,5.00,Whatever"]);
    expect(a.transactions[0].externalId).toBe(b.transactions[0].externalId);
  });

  it("assignExternalIds counts occurrences in file order", () => {
    const rows = [
      { date: "2026-01-05", amountCents: 500, description: "Coffee" },
      { date: "2026-01-05", amountCents: 500, description: "COFFEE" },
      { date: "2026-01-06", amountCents: 500, description: "Coffee" },
    ];
    const { ids, duplicates } = assignExternalIds(rows, "k");
    expect(duplicates).toBe(1);
    expect(ids[0]).toBe(externalIdFor({ accountKey: "k", ...rows[0], occurrenceIndex: 0 }));
    expect(ids[1]).toBe(externalIdFor({ accountKey: "k", ...rows[1], occurrenceIndex: 1 }));
    expect(ids[2]).toBe(externalIdFor({ accountKey: "k", ...rows[2], occurrenceIndex: 0 }));
  });
});
