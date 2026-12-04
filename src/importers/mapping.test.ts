import { describe, expect, it } from "vitest";
import { ImportConfigError, importCsv, inspectCsv, type ColumnMapping } from "./index";
import { missingColumns, resolveColumn, suggestMapping, uniqueHeaders } from "./mapping";
import { fixture } from "./__fixtures__/load";

const manual = (text: string, mapping: ColumnMapping, extra: object = {}) =>
  importCsv(text, { accountKey: "manual-acct", mapping, ...extra });

describe("manual mapping path", () => {
  it("maps arbitrary headers with a single signed column", () => {
    const text = "When,What,How much\n2026-01-05,Cafe,-4.50\n2026-01-06,Salary,1000.00\n";
    const r = manual(text, {
      dateColumn: "When",
      descriptionColumn: "What",
      amount: { kind: "single", column: "How much", invert: true },
    });
    expect(r.preset).toBeUndefined();
    expect(r.transactions.map((t) => [t.date, t.amountCents, t.merchant])).toEqual([
      ["2026-01-05", 450, "Cafe"],
      ["2026-01-06", -100000, "Salary"],
    ]);
  });

  it("maps a type column (Sale/Payment/Return style) and reports unknown types per row", () => {
    const text = [
      "When,What,Amt,Kind",
      "2026-01-05,Cafe,4.50,Sale",
      "2026-01-06,Cafe,4.50,Return",
      "2026-01-07,Card payment,200.00,Payment",
      "2026-01-08,Odd,1.00,Mystery",
    ].join("\n");
    const r = manual(text, {
      dateColumn: "When",
      descriptionColumn: "What",
      amount: { kind: "typeColumn", amountColumn: "Amt", typeColumn: "Kind", outValues: ["Sale"], inValues: ["Return", "Payment"] },
      transfer: { typeColumn: "Kind", typeValues: ["Payment"] },
    });
    expect(r.transactions.map((t) => [t.amountCents, t.isTransfer])).toEqual([
      [450, false],
      [-450, false],
      [-20000, true],
    ]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatchObject({ rowNumber: 5 });
    expect(r.errors[0].reason).toMatch(/Mystery/);
  });

  it("maps debit/credit columns", () => {
    const text = "Posted;Memo;Out;In\n05.01.2026;Cafe;4,50;\n06.01.2026;Pay;;100,00\n";
    // semicolon delimiter and day-first dates; comma decimals are rejected rather than misread
    const r = manual(text, {
      dateColumn: "Posted",
      dateFormat: "DMY",
      descriptionColumn: "Memo",
      amount: { kind: "debitCredit", debitColumn: "Out", creditColumn: "In" },
    });
    expect(r.transactions).toHaveLength(0);
    expect(r.errors).toHaveLength(2);
    expect(r.errors[0].reason).toMatch(/Invalid amount/);

    const ok = manual("Posted;Memo;Out;In\n05.01.2026;Cafe;4.50;\n06.01.2026;Pay;;100.00\n", {
      dateColumn: "Posted",
      dateFormat: "DMY",
      descriptionColumn: "Memo",
      amount: { kind: "debitCredit", debitColumn: "Out", creditColumn: "In" },
    });
    expect(ok.transactions.map((t) => [t.date, t.amountCents])).toEqual([
      ["2026-01-05", 450],
      ["2026-01-06", -10000],
    ]);
  });

  it("supports a category column plus a caller-supplied category map", () => {
    const text = "Date,Desc,Amount,Cat\n2026-01-05,Cafe,4.50,Eating Out\n2026-01-06,Thing,9.00,Whatever\n";
    const r = manual(
      text,
      { dateColumn: "Date", descriptionColumn: "Desc", categoryColumn: "Cat", amount: { kind: "single", column: "Amount" } },
      { categoryMap: { "eating out": "dining" } },
    );
    expect(r.transactions.map((t) => [t.category, t.rawCategory])).toEqual([
      ["dining", "Eating Out"],
      [undefined, "Whatever"],
    ]);
  });

  it("works on headerless files with positional column refs", () => {
    const text = "01/05/2026,Cafe,-4.50\n01/06/2026,Salary,1000.00\n";
    const r = manual(text, {
      hasHeader: false,
      dateColumn: "#1",
      descriptionColumn: "#2",
      amount: { kind: "single", column: "#3", invert: true },
    });
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => [t.date, t.amountCents])).toEqual([
      ["2026-01-05", 450],
      ["2026-01-06", -100000],
    ]);
    expect(r.transactions[0].raw).toEqual({ "Column 1": "01/05/2026", "Column 2": "Cafe", "Column 3": "-4.50" });
  });

  it("finds the header below preamble lines for a manual mapping", () => {
    const text = 'Statement for sample\n"Account","Fictional"\n\nWhen,What,Amt\n2026-01-05,Cafe,4.50\n';
    const r = manual(text, { dateColumn: "when", descriptionColumn: "WHAT", amount: { kind: "single", column: "amt" } });
    expect(r.transactions).toHaveLength(1);
    expect(r.transactions[0].rowNumber).toBe(5);
  });

  it("a mapping overrides a wrong preset: user is never stuck", () => {
    // Looks like Discover but with a renamed amount column, so the preset cannot apply.
    const text = fixture("discover.csv").replace("Amount", "Charge");
    expect(() => importCsv(text, { accountKey: "a", presetId: "discover-card" })).toThrow(ImportConfigError);
    const r = importCsv(text, {
      accountKey: "a",
      presetId: "discover-card",
      mapping: { dateColumn: "Trans. Date", descriptionColumn: "Description", amount: { kind: "single", column: "Charge" } },
    });
    expect(r.transactions).toHaveLength(4);
    expect(r.preset).toBeUndefined();
  });

  it("uses generic transfer patterns by default and lets callers opt out", () => {
    const text = "Date,Desc,Amount\n2026-01-05,Transfer to savings,50.00\n";
    const base = { dateColumn: "Date", descriptionColumn: "Desc", amount: { kind: "single", column: "Amount" } } as const;
    expect(manual(text, base).transactions[0].isTransfer).toBe(true);
    expect(manual(text, { ...base, transfer: { useGenericPatterns: false } }).transactions[0].isTransfer).toBe(false);
    expect(manual(text, { ...base, transfer: { useGenericPatterns: false, descriptionPatterns: ["savings"] } }).transactions[0].isTransfer).toBe(true);
  });

  it("ignores an invalid user-supplied transfer regex instead of failing", () => {
    const text = "Date,Desc,Amount\n2026-01-05,Cafe,5.00\n";
    const r = manual(text, {
      dateColumn: "Date",
      descriptionColumn: "Desc",
      amount: { kind: "single", column: "Amount" },
      transfer: { descriptionPatterns: ["(unclosed"] },
    });
    expect(r.transactions[0].isTransfer).toBe(false);
  });
});

describe("column resolution", () => {
  it("matches headers ignoring case, spacing and punctuation, and supports #N", () => {
    const headers = ["Card No.", " Trans. Date ", "Amount"];
    expect(resolveColumn(headers, "card no")).toBe(0);
    expect(resolveColumn(headers, "TRANS DATE")).toBe(1);
    expect(resolveColumn(headers, "#3")).toBe(2);
    expect(resolveColumn(headers, "#4")).toBe(-1);
    expect(resolveColumn(headers, "nope")).toBe(-1);
    expect(resolveColumn(headers, "")).toBe(-1);
  });

  it("lists missing required columns", () => {
    const m: ColumnMapping = { dateColumn: "Date", descriptionColumn: "Desc", amount: { kind: "single", column: "Amt" } };
    expect(missingColumns(["Date", "Desc"], m)).toEqual(["Amt"]);
  });

  it("makes header names unique for the raw record", () => {
    expect(uniqueHeaders(["A", "A", "", "A"])).toEqual(["A", "A (2)", "Column 3", "A (3)"]);
  });
});

describe("suggestMapping / inspectCsv (feeds the manual-mapping UI)", () => {
  it("suggests a debit/credit mapping", () => {
    expect(suggestMapping(["Posted Date", "Payee", "Withdrawal", "Deposit"])).toEqual({
      dateColumn: "Posted Date",
      descriptionColumn: "Payee",
      amount: { kind: "debitCredit", debitColumn: "Withdrawal", creditColumn: "Deposit" },
    });
  });

  it("guesses the sign of a single amount column from sample rows", () => {
    const headers = ["Date", "Description", "Amount"];
    const spendingNegative = suggestMapping(headers, [["", "", "-5.00"], ["", "", "-7.00"], ["", "", "100.00"]]);
    expect(spendingNegative?.amount).toEqual({ kind: "single", column: "Amount", invert: true });
    const spendingPositive = suggestMapping(headers, [["", "", "5.00"], ["", "", "7.00"], ["", "", "-100.00"]]);
    expect(spendingPositive?.amount).toEqual({ kind: "single", column: "Amount", invert: false });
  });

  it("returns null when columns cannot be guessed", () => {
    expect(suggestMapping(["Foo", "Bar"])).toBeNull();
  });

  it("inspectCsv exposes headers, samples, detection and a suggestion for unknown formats", () => {
    const text = "Account info line\nDate,Description,Amount\n01/05/2026,Cafe,-4.50\n01/06/2026,Tea,-3.00\n01/07/2026,Pay,100.00\n";
    const info = inspectCsv(text);
    expect(info.headers).toEqual(["Date", "Description", "Amount"]);
    expect(info.hasHeader).toBe(true);
    expect(info.headerLine).toBe(2);
    expect(info.rowCount).toBe(3);
    expect(info.sampleRows[0]).toEqual(["01/05/2026", "Cafe", "-4.50"]);
    expect(info.detection.preset).toBeUndefined();
    expect(info.suggestedMapping?.amount).toEqual({ kind: "single", column: "Amount", invert: true });
  });

  it("inspectCsv detects a preset and handles headerless files", () => {
    expect(inspectCsv(fixture("amex.csv")).detection.preset?.id).toBe("amex-card");
    const headerless = inspectCsv("01/05/2026,Cafe,-4.50\n01/06/2026,Tea,-3.00");
    expect(headerless.hasHeader).toBe(false);
    expect(headerless.headers).toEqual(["Column 1", "Column 2", "Column 3"]);
    expect(headerless.suggestedMapping).toBeNull();
  });
});

describe("configuration errors are explicit, not crashes", () => {
  it("empty file", () => {
    expect(() => importCsv("", { accountKey: "a" })).toThrow(expect.objectContaining({ code: "EMPTY" }));
  });

  it("unknown headers with no mapping -> NO_PRESET carrying the headers", () => {
    try {
      importCsv("Foo,Bar\n1,2\n", { accountKey: "a" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ImportConfigError);
      expect((e as ImportConfigError).code).toBe("NO_PRESET");
      expect((e as ImportConfigError).details.headers).toEqual(["Foo", "Bar"]);
    }
  });

  it("unknown preset id", () => {
    expect(() => importCsv("a,b\n1,2", { accountKey: "a", presetId: "nope" })).toThrow(
      expect.objectContaining({ code: "UNKNOWN_PRESET" }),
    );
  });

  it("wrong preset for the file -> MISSING_COLUMNS listing what is absent", () => {
    try {
      importCsv(fixture("amex.csv"), { accountKey: "a", presetId: "citi-card" });
      expect.unreachable();
    } catch (e) {
      expect((e as ImportConfigError).code).toBe("MISSING_COLUMNS");
      expect((e as ImportConfigError).details.missing).toEqual(["Debit", "Credit"]);
    }
  });
});
