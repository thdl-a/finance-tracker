import { describe, expect, it } from "vitest";
import { cleanMerchant, normalizeDate, parseAmount, resolveAmount, type SignStrategy } from "./normalize";

describe("normalizeDate", () => {
  it.each([
    ["01/05/2026", "2026-01-05"],
    ["1/5/26", "2026-01-05"],
    ["12/31/99", "1999-12-31"],
    ["2026-01-05", "2026-01-05"],
    ["2026/1/5", "2026-01-05"],
    ["05 Jan 2026", "2026-01-05"],
    ["5 January 2026", "2026-01-05"],
    ["5-Jan-26", "2026-01-05"],
    ["Jan 05, 2026", "2026-01-05"],
    ["January 5, 2026", "2026-01-05"],
    ["Sept 9 2026", "2026-09-09"],
    ["2026-01-05T10:20:30Z", "2026-01-05"],
    ["01/05/2026 3:04 PM", "2026-01-05"],
    ["  01/05/2026  ", "2026-01-05"],
    ["02/29/2028", "2028-02-29"],
  ])("parses %s", (input, expected) => {
    expect(normalizeDate(input)).toBe(expected);
  });

  it.each(["", "   ", "02/30/2026", "02/29/2027", "13/01/2026", "00/10/2026", "2026-13-01", "2026-00-10", "Foo 5, 2026", "31 Feb 2026", "hello", "1/2", "12345"])(
    "rejects %j",
    (input) => {
      expect(normalizeDate(input)).toBeNull();
    },
  );

  it("treats numeric dates as month-first by default and honours DMY / YMD overrides", () => {
    expect(normalizeDate("03/04/2026")).toBe("2026-03-04");
    expect(normalizeDate("03/04/2026", "DMY")).toBe("2026-04-03");
    expect(normalizeDate("26/01/2026", "DMY")).toBe("2026-01-26");
    expect(normalizeDate("26/01/2026")).toBeNull(); // month 26 is impossible under auto
    expect(normalizeDate("26/01/05", "YMD")).toBe("2026-01-05");
  });
});

describe("parseAmount", () => {
  it.each([
    ["12.00", 1200],
    ["$1,234.56", 123456],
    ["-12.00", -1200],
    ["(12.00)", -1200],
    ["12.00-", -1200],
    ["-$5.00", -500],
    ["$-5.00", -500],
    ["+7.5", 750],
    [".5", 50],
    ["1000", 100000],
    ["USD 20.00", 2000],
    ["0.00", 0],
    ["-0.00", 0],
    ["  ( $1,000.00 ) ", -100000],
  ])("parses %s", (input, cents) => {
    expect(parseAmount(input)).toBe(cents);
  });

  it("returns null for empty cells", () => {
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("   ")).toBeNull();
  });

  it("never returns negative zero", () => {
    expect(Object.is(parseAmount("-0.00"), 0)).toBe(true);
  });

  it.each(["abc", "1.2.3", "1,23", "1.234,56", "(-5.00)", "--5", "5.00--", "$", "-", "12-34", "N/A"])(
    "throws on %j",
    (input) => {
      expect(() => parseAmount(input)).toThrow(/Invalid amount/);
    },
  );
});

describe("resolveAmount sign strategies (positive = money out)", () => {
  const cells = (o: Record<string, string>) => (c: string) => o[c] ?? "";

  it("single: as-is, or inverted", () => {
    const asIs: SignStrategy = { kind: "single", column: "Amt" };
    const inv: SignStrategy = { kind: "single", column: "Amt", invert: true };
    expect(resolveAmount(asIs, cells({ Amt: "12.00" }))).toBe(1200);
    expect(resolveAmount(inv, cells({ Amt: "-12.00" }))).toBe(1200);
    expect(resolveAmount(inv, cells({ Amt: "12.00" }))).toBe(-1200);
    expect(Object.is(resolveAmount(inv, cells({ Amt: "0.00" })), 0)).toBe(true);
  });

  it("single: empty amount is an error", () => {
    expect(() => resolveAmount({ kind: "single", column: "Amt" }, cells({ Amt: "" }))).toThrow(/Missing amount/);
  });

  it("debitCredit: debit out, credit in, regardless of how signs are printed", () => {
    const s: SignStrategy = { kind: "debitCredit", debitColumn: "D", creditColumn: "C" };
    expect(resolveAmount(s, cells({ D: "10.00", C: "" }))).toBe(1000);
    expect(resolveAmount(s, cells({ D: "-10.00", C: "" }))).toBe(1000);
    expect(resolveAmount(s, cells({ D: "", C: "10.00" }))).toBe(-1000);
    expect(resolveAmount(s, cells({ D: "", C: "-10.00" }))).toBe(-1000);
    expect(resolveAmount(s, cells({ D: "0.00", C: "" }))).toBe(0);
    expect(() => resolveAmount(s, cells({ D: "", C: "" }))).toThrow(/both/);
  });

  it("typeColumn: type decides the sign, magnitude from the amount", () => {
    const s: SignStrategy = {
      kind: "typeColumn",
      amountColumn: "A",
      typeColumn: "T",
      outValues: ["Sale", "Debit"],
      inValues: ["Payment", "Return"],
    };
    expect(resolveAmount(s, cells({ A: "5.00", T: "SALE" }))).toBe(500);
    expect(resolveAmount(s, cells({ A: "-5.00", T: " debit " }))).toBe(500);
    expect(resolveAmount(s, cells({ A: "5.00", T: "Return" }))).toBe(-500);
    expect(resolveAmount(s, cells({ A: "-5.00", T: "Payment" }))).toBe(-500);
    expect(() => resolveAmount(s, cells({ A: "5.00", T: "Mystery" }))).toThrow(/Unrecognized transaction type/);
  });
});

describe("cleanMerchant", () => {
  it.each([
    ["  FICTIONAL   COFFEE  ", "FICTIONAL COFFEE"],
    ["FICTIONAL COFFEE #123", "FICTIONAL COFFEE"],
    ["FICTIONAL COFFEE # 123", "FICTIONAL COFFEE"],
    ["PRETEND GROCER STORE 4412", "PRETEND GROCER"],
    ["PRETEND GROCER 4412", "PRETEND GROCER"],
    ["PRETEND GROCER  SEATTLE WA", "PRETEND GROCER"],
    ["PRETEND GROCER 4412  SEATTLE WA", "PRETEND GROCER"],
    ["SQ *SAMPLE BAKERY", "SAMPLE BAKERY"],
    ["TST* SAMPLE TACOS", "SAMPLE TACOS"],
  ])("%j -> %j", (input, expected) => {
    expect(cleanMerchant(input)).toBe(expected);
  });

  it("is conservative: leaves names with meaningful digits or short numbers alone", () => {
    expect(cleanMerchant("7-ELEVEN")).toBe("7-ELEVEN");
    expect(cleanMerchant("STUDIO 54")).toBe("STUDIO 54");
    expect(cleanMerchant("AMZN Mktp US*2K4AB")).toBe("AMZN Mktp US*2K4AB");
    expect(cleanMerchant("1234")).toBe("1234");
    expect(cleanMerchant("Pay Rent NYC")).toBe("Pay Rent NYC");
  });

  it("never returns an empty string for non-empty input", () => {
    expect(cleanMerchant("#12")).toBe("#12");
    expect(cleanMerchant("")).toBe("");
  });
});
