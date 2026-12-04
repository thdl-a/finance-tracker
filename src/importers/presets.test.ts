import { describe, expect, it } from "vitest";
import { importCsv } from "./index";
import { PRESETS } from "./presets";
import type { ParsedTransaction } from "./types";
import { fixture } from "./__fixtures__/load";


const run = (file: string, presetId?: string) => importCsv(fixture(file), { accountKey: "test-acct", presetId });
const pick = (t: ParsedTransaction) => ({
  date: t.date,
  amountCents: t.amountCents,
  merchant: t.merchant,
  category: t.category,
  isTransfer: t.isTransfer,
});

describe("preset registry", () => {
  it("has the eight institutions, all unverified, with unique ids", () => {
    expect(PRESETS).toHaveLength(8);
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(8);
    expect(PRESETS.every((p) => p.verified === false)).toBe(true);
    expect(new Set(PRESETS.map((p) => p.institution))).toEqual(
      new Set(["Chase", "TD Bank", "Ally", "American Express", "Capital One", "Discover", "Citi"]),
    );
  });
});

describe("each preset parses its fixture with correct signs (positive = out)", () => {
  it("Chase credit card: purchases negative in source -> positive; payment/return negative", () => {
    const r = run("chase-card.csv");
    expect(r.preset).toBe("chase-card");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map(pick)).toEqual([
      { date: "2026-01-05", amountCents: 450, merchant: "FICTIONAL COFFEE", category: "dining", isTransfer: false },
      { date: "2026-01-06", amountCents: 8217, merchant: "PRETEND GROCER", category: "groceries", isTransfer: false },
      { date: "2026-01-07", amountCents: 4000, merchant: "IMAGINARY GAS STATION", category: "gas", isTransfer: false },
      { date: "2026-01-08", amountCents: 6500, merchant: "MADE-UP SHOES", category: undefined, isTransfer: false },
      { date: "2026-01-09", amountCents: -6500, merchant: "MADE-UP SHOES", category: undefined, isTransfer: false },
      { date: "2026-01-10", amountCents: -50000, merchant: "AUTOMATIC PAYMENT - THANK YOU", category: undefined, isTransfer: true },
    ]);
    expect(r.transactions[3].rawCategory).toBe("Shopping");
    expect(r.transactions[0].raw["Post Date"]).toBe("01/06/2026");
  });

  it("Chase checking: debits negative in source -> positive; tolerates trailing commas", () => {
    const r = run("chase-checking.csv");
    expect(r.preset).toBe("chase-checking");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map(pick)).toEqual([
      { date: "2026-01-05", amountCents: 4520, merchant: "PRETEND GROCER", category: undefined, isTransfer: false },
      { date: "2026-01-06", amountCents: -250000, merchant: "ACME WIDGETS PAYROLL", category: undefined, isTransfer: false },
      { date: "2026-01-07", amountCents: 50000, merchant: "CHASE CREDIT CRD AUTOPAY", category: undefined, isTransfer: true },
      { date: "2026-01-08", amountCents: 20000, merchant: "Online Transfer to SAV ...1234", category: undefined, isTransfer: true },
    ]);
  });

  it("TD Bank: Debit column out, Credit column in", () => {
    const r = run("td-bank.csv");
    expect(r.preset).toBe("td-bank-checking");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => t.amountCents)).toEqual([1840, -240000, 120000, 999]);
    expect(r.transactions.every((t) => !t.isTransfer)).toBe(true);
  });

  it("Ally: signed amount (withdrawals negative) inverted; handles spaces after header commas", () => {
    const r = run("ally.csv");
    expect(r.preset).toBe("ally-bank");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => [t.date, t.amountCents, t.isTransfer])).toEqual([
      ["2026-01-05", 2500, false],
      ["2026-01-06", -150000, false],
      ["2026-01-07", 30000, true],
      ["2026-01-08", 12000, true],
    ]);
  });

  it("American Express: charges positive as-is, multi-line quoted field, categories mapped", () => {
    const r = run("amex.csv");
    expect(r.preset).toBe("amex-card");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map(pick)).toEqual([
      { date: "2026-01-05", amountCents: 3250, merchant: "FICTIONAL BISTRO", category: "dining", isTransfer: false },
      { date: "2026-01-06", amountCents: 7610, merchant: "PRETEND MARKET", category: "groceries", isTransfer: false },
      { date: "2026-01-07", amountCents: -1200, merchant: "PRETEND MARKET", category: "groceries", isTransfer: false },
      { date: "2026-01-08", amountCents: -25000, merchant: "AUTOPAY PAYMENT - THANK YOU", category: undefined, isTransfer: true },
    ]);
    // Row numbers are physical lines: the first record spans two lines.
    expect(r.transactions.map((t) => t.rowNumber)).toEqual([2, 4, 5, 6]);
    expect(r.transactions[0].raw["Extended Details"]).toContain("\nSPRINGFIELD");
  });

  it("Capital One: Debit/Credit columns, ISO dates, payment flagged by description", () => {
    const r = run("capital-one.csv");
    expect(r.preset).toBe("capital-one-card");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map(pick)).toEqual([
      { date: "2026-01-05", amountCents: 2345, merchant: "FICTIONAL DINER", category: "dining", isTransfer: false },
      { date: "2026-01-06", amountCents: 31000, merchant: "IMAGINARY AIRLINES", category: "travel", isTransfer: false },
      { date: "2026-01-07", amountCents: -4500, merchant: "IMAGINARY AIRLINES", category: "travel", isTransfer: false },
      { date: "2026-01-08", amountCents: -40000, merchant: "CAPITAL ONE AUTOPAY PYMT", category: undefined, isTransfer: true },
    ]);
  });

  it("Discover: purchases positive as-is, credits negative, DIRECTPAY is a transfer", () => {
    const r = run("discover.csv");
    expect(r.preset).toBe("discover-card");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map(pick)).toEqual([
      { date: "2026-01-05", amountCents: 5430, merchant: "PRETEND SUPERMARKET", category: "groceries", isTransfer: false },
      { date: "2026-01-06", amountCents: 1275, merchant: "SAMPLE BURGER JOINT", category: "dining", isTransfer: false },
      { date: "2026-01-07", amountCents: -1275, merchant: "SAMPLE BURGER JOINT", category: "dining", isTransfer: false },
      { date: "2026-01-08", amountCents: -30000, merchant: "DIRECTPAY FULL BALANCE", category: undefined, isTransfer: true },
    ]);
  });

  it("Citi: Debit/Credit columns (debits printed negative), payment flagged", () => {
    const r = run("citi.csv");
    expect(r.preset).toBe("citi-card");
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => [t.amountCents, t.isTransfer, t.merchant])).toEqual([
      [19999, false, "PRETEND ELECTRONICS"],
      [-5000, false, "PRETEND ELECTRONICS"],
      [-30000, true, "ONLINE PAYMENT, THANK YOU"],
    ]);
  });
});

describe("transfers are not categorised and are flagged", () => {
  it("transfers never carry a category, even when the issuer supplies one", () => {
    const text = [
      "Trans. Date,Post Date,Description,Amount,Category",
      "01/08/2026,01/09/2026,DIRECTPAY FULL BALANCE,-300.00,Restaurants",
    ].join("\n");
    const [t] = importCsv(text, { accountKey: "a", presetId: "discover-card" }).transactions;
    expect(t.isTransfer).toBe(true);
    expect(t.category).toBeUndefined();
    expect(t.rawCategory).toBe("Restaurants");
  });

  it("does not flag ordinary bill payments on a bank account as transfers", () => {
    const r = run("ally.csv");
    expect(r.transactions[0].merchant).toBe("Fictional Power Co. Bill Pay");
    expect(r.transactions[0].isTransfer).toBe(false);
  });
});
