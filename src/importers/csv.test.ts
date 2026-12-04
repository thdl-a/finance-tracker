import { describe, expect, it } from "vitest";
import { detectDelimiter, findHeaderRow, parseCsv, parseRecords } from "./csv";

const rows = (text: string, d = ",") => parseRecords(text, d).map((r) => r.fields);

describe("parseRecords (RFC 4180)", () => {
  it("parses plain fields and trims whitespace", () => {
    expect(rows("a, b ,c\n1,2,3")).toEqual([
      ["a", "b", "c"],
      ["1", "2", "3"],
    ]);
  });

  it("handles quoted fields with delimiters and escaped quotes", () => {
    expect(rows('a,"b, with comma","say ""hi"""\n')).toEqual([["a", "b, with comma", 'say "hi"']]);
  });

  it("handles a field that is only an escaped quote and empty quoted fields", () => {
    expect(rows('"""",""," "')).toEqual([['"', "", ""]]);
  });

  it("keeps newlines inside quoted fields and normalizes them to \\n", () => {
    const recs = parseRecords('id,note\r\n1,"line one\r\nline two"\r\n2,"cr only\rhere"\r\n', ",");
    expect(recs.map((r) => r.fields)).toEqual([
      ["id", "note"],
      ["1", "line one\nline two"],
      ["2", "cr only\nhere"],
    ]);
  });

  it("reports the starting line of each record, counting newlines inside quotes", () => {
    const recs = parseRecords('h1,h2\n1,"a\nb"\n\n3,c', ",");
    expect(recs.map((r) => r.line)).toEqual([1, 2, 5]);
  });

  it("treats CRLF, LF and CR line endings the same", () => {
    const expected = [
      ["a", "b"],
      ["1", "2"],
    ];
    expect(rows("a,b\r\n1,2\r\n")).toEqual(expected);
    expect(rows("a,b\n1,2\n")).toEqual(expected);
    expect(rows("a,b\r1,2\r")).toEqual(expected);
  });

  it("strips a UTF-8 BOM", () => {
    const recs = parseRecords("﻿Date,Amount\n01/01/2026,1", ",");
    expect(recs[0].fields[0]).toBe("Date");
  });

  it("drops blank lines, including trailing ones, but keeps empty fields in real rows", () => {
    expect(rows("a,b\n\n1,\n\n\n")).toEqual([
      ["a", "b"],
      ["1", ""],
    ]);
  });

  it("does not require a trailing newline", () => {
    expect(rows("a,b\n1,2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("returns ragged rows as-is without throwing", () => {
    expect(rows("a,b,c\n1,2\n1,2,3,4")).toEqual([
      ["a", "b", "c"],
      ["1", "2"],
      ["1", "2", "3", "4"],
    ]);
  });

  it("flags an unterminated quote instead of crashing", () => {
    const recs = parseRecords('a,b\n1,"never closed\n2,3', ",");
    expect(recs).toHaveLength(2);
    expect(recs[1].unterminatedQuote).toBe(true);
  });

  it("is lenient about a quote in the middle of an unquoted field", () => {
    expect(rows('12" PIZZA,3')).toEqual([['12" PIZZA', "3"]]);
  });

  it("returns nothing for empty input", () => {
    expect(rows("")).toEqual([]);
    expect(rows("\n\r\n  \n")).toEqual([]);
  });
});

describe("detectDelimiter", () => {
  it("detects comma, semicolon and tab", () => {
    expect(detectDelimiter("a,b,c\n1,2,3")).toBe(",");
    expect(detectDelimiter("a;b;c\n1;2;3")).toBe(";");
    expect(detectDelimiter("a\tb\tc\n1\t2\t3")).toBe("\t");
  });

  it("prefers the consistent delimiter when commas also appear as decimals", () => {
    expect(detectDelimiter("date;desc;amount\n01/05/2026;coffee;4,50\n01/06/2026;tea;3,25")).toBe(";");
  });

  it("is not fooled by delimiters inside quotes", () => {
    expect(detectDelimiter('a,b\n"x;y;z",2\n"p;q;r",3')).toBe(",");
  });

  it("defaults to comma for single-column input", () => {
    expect(detectDelimiter("just one column\nanother")).toBe(",");
  });

  it("parseCsv auto-detects", () => {
    const { delimiter, records } = parseCsv("a;b\n1;2");
    expect(delimiter).toBe(";");
    expect(records).toHaveLength(2);
  });
});

describe("findHeaderRow", () => {
  const find = (text: string) => {
    const records = parseRecords(text, ",");
    return { records, loc: findHeaderRow(records) };
  };

  it("finds the header at the top", () => {
    const { loc } = find("Date,Description,Amount\n01/05/2026,Coffee,-4.50\n01/06/2026,Tea,-3.00");
    expect(loc).toMatchObject({ headerIndex: 0, dataStart: 1 });
  });

  it("skips preamble lines before the header", () => {
    const { records, loc } = find(
      [
        "Account Summary",
        '"Account Name","Fictional Checking"',
        "Generated for sample use",
        "",
        "Date,Description,Amount",
        "01/05/2026,Coffee,-4.50",
        "01/06/2026,Tea,-3.00",
      ].join("\n"),
    );
    expect(loc.headerIndex).not.toBeNull();
    expect(records[loc.headerIndex!].fields).toEqual(["Date", "Description", "Amount"]);
    expect(records[loc.dataStart].fields[1]).toBe("Coffee");
  });

  it("reports headerless files (first record is already data)", () => {
    const { loc } = find("01/05/2026,Coffee,-4.50\n01/06/2026,Tea,-3.00");
    expect(loc).toMatchObject({ headerIndex: null, dataStart: 0, width: 3 });
  });

  it("tolerates a header one column narrower than the data (trailing commas)", () => {
    const { loc } = find("A,B,C\n01/05/2026,x,1,\n01/06/2026,y,2,");
    expect(loc.headerIndex).toBe(0);
  });
});
