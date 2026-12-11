import { afterEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_TYPES } from "@/db/schema";
import { parseAccountSet, type SimplefinAccount } from "./client";
import { FIXTURE_IDS, fixtureAccounts } from "./fixtures";
import {
  balanceCentsFor,
  parseAmountCents,
  simplefinImporter,
  suggestedFlipSign,
  syncsTransactions,
  transactionsFor,
  TRANSACTION_TYPES,
  unixToIsoDate,
  type AccountLink,
} from "./mapping";

/** The fixtures as the client hands them over (pending included, as with pending=1). */
function accounts(): Record<keyof typeof FIXTURE_IDS, SimplefinAccount> {
  const set = parseAccountSet({ errors: [], accounts: fixtureAccounts() });
  const byId = (id: string) => set.accounts.find((a) => a.id === id)!;
  return { checking: byId(FIXTURE_IDS.checking), card: byId(FIXTURE_IDS.card), retirement: byId(FIXTURE_IDS.retirement), euro: byId(FIXTURE_IDS.euro) };
}
const link = (a: SimplefinAccount, over: Partial<AccountLink> = {}): AccountLink => ({
  remoteAccountId: a.id,
  accountType: "checking",
  flipSign: false,
  transactionsFrom: null,
  ...over,
});
const at = (iso: string) => Date.parse(iso) / 1000;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseAmountCents", () => {
  it("parses decimal strings exactly", () => {
    const cases: [string, number][] = [
      ["12.34", 1234],
      ["-0.5", -50],
      ["1000", 100000],
      ["00.00", 0], // seen in the SimpleFIN demo
      ["+5", 500],
      [".5", 50],
      ["5.", 500],
      [" 12.34\n", 1234],
      ["19.99", 1999], // 19.99 * 100 = 1998.9999999999998 in floating point
      ["4.35", 435],
      ["-33293.43", -3329343],
      ["1234567.89", 123456789],
      ["12.3400", 1234],
      ["0.005", 1],
      ["-0.005", -1],
      ["0.0049", 0],
      ["1.239", 124],
      ["-1.235", -124],
      ["9999999999999.99", 999999999999999],
    ];
    for (const [input, cents] of cases) expect(parseAmountCents(input), input).toBe(cents);
  });
  it("never returns negative zero", () => {
    expect(Object.is(parseAmountCents("-0.00"), 0)).toBe(true);
    expect(Object.is(parseAmountCents("-0.001"), 0)).toBe(true);
  });
  it("rejects anything that isn't a plain decimal", () => {
    for (const bad of ["", " ", "abc", "1,234.56", "$5", "1e3", "--5", "5-", "+-5", "1.2.3", ".", "-", "NaN", "Infinity", "0x10", "(5.00)", "5 00", "99999999999999.99"]) {
      expect(() => parseAmountCents(bad), bad).toThrow();
    }
  });
});

describe("unixToIsoDate", () => {
  const midnight = at("2026-11-03T00:00:00Z");
  it("utc keeps a midnight-UTC posting on its day in US time zones (local would not)", () => {
    vi.stubEnv("TZ", "America/New_York");
    expect(unixToIsoDate(midnight, "utc")).toBe("2026-11-03");
    expect(unixToIsoDate(midnight, "local")).toBe("2026-11-02");
    vi.stubEnv("TZ", "Pacific/Honolulu");
    expect(unixToIsoDate(midnight + 86_399, "utc")).toBe("2026-11-03");
  });
  it("local follows the server's time zone", () => {
    vi.stubEnv("TZ", "Pacific/Kiritimati"); // UTC+14
    expect(unixToIsoDate(at("2026-11-03T12:00:00Z"), "local")).toBe("2026-11-04");
    vi.stubEnv("TZ", "UTC");
    expect(unixToIsoDate(at("2026-11-03T12:00:00Z"), "local")).toBe("2026-11-03");
  });
  it("rejects invalid times", () => {
    expect(() => unixToIsoDate(Number.NaN, "utc")).toThrow();
    expect(() => unixToIsoDate(-1, "utc")).toThrow();
  });
});

describe("transactionsFor", () => {
  it("checking: deposits are money in (negative), purchases money out (positive)", () => {
    const { checking } = accounts();
    const r = transactionsFor(checking, link(checking));
    expect(r.accountError).toBeNull();
    expect(r.errors).toEqual([]);
    expect(r.transactions.map((t) => [t.date, t.amountCents, t.merchant, t.isTransfer])).toEqual([
      ["2026-11-03", -185000, "ACME WIDGETS PAYROLL", false],
      ["2026-11-04", 6420, "GREENLEAF MARKET", false], // transacted_at (Nov 4), not posted (Nov 5)
      ["2026-11-20", 25000, "Online Transfer to Rewards Card", true],
    ]);
    const grocery = r.transactions[1];
    expect(grocery).toMatchObject({
      currency: "USD",
      description: "GREENLEAF MARKET #0421",
      externalId: `${FIXTURE_IDS.checking}:T1002`,
      rowNumber: 2,
      raw: {
        account: FIXTURE_IDS.checking,
        id: "T1002",
        amount: "-64.20",
        posted: String(at("2026-11-05T12:00:00Z")),
        transacted_at: String(at("2026-11-04T12:00:00Z")),
        payee: "Greenleaf Market",
        memo: "GREENLEAF MARKET #0421 SPRINGFIELD",
      },
    });
    expect(grocery.category).toBeUndefined();
  });

  it("credit card: purchase out, refund and payment in; the payment is a transfer; pending skipped", () => {
    const { card } = accounts();
    const r = transactionsFor(card, link(card, { accountType: "credit_card" }));
    expect(r.transactions.map((t) => [t.date, t.amountCents, t.description, t.isTransfer, t.rowNumber])).toEqual([
      ["2026-11-05", 4210, "CORNER BISTRO", false, 1],
      ["2026-11-10", -1500, "REFUND OUTDOOR GEAR CO", false, 2],
      ["2026-11-21", -25000, "AUTOMATIC PAYMENT - THANK YOU", true, 3],
    ]);
    expect(r.skippedPending).toBe(1);
  });

  it("flipSign inverts every amount", () => {
    const { card } = accounts();
    const normal = transactionsFor(card, link(card, { accountType: "credit_card" })).transactions.map((t) => t.amountCents);
    const flipped = transactionsFor(card, link(card, { accountType: "credit_card", flipSign: true })).transactions.map((t) => t.amountCents);
    expect(flipped).toEqual(normal.map((c) => -c));
  });

  it("skips pending ones even if not flagged, as long as posted is 0", () => {
    const { card } = accounts();
    card.transactions = [{ id: "P", posted: 0, amount: "-1.00", description: "HOLD", pending: false }];
    const r = transactionsFor(card, link(card, { accountType: "credit_card" }));
    expect(r.transactions).toEqual([]);
    expect(r.skippedPending).toBe(1);
  });

  it("the cut-over date is inclusive", () => {
    const { card } = accounts();
    const from = (d: string) => transactionsFor(card, link(card, { accountType: "credit_card", transactionsFrom: d }));
    expect(from("2026-11-05").transactions.map((t) => t.date)).toEqual(["2026-11-05", "2026-11-10", "2026-11-21"]);
    const later = from("2026-11-10");
    expect(later.transactions.map((t) => t.date)).toEqual(["2026-11-10", "2026-11-21"]);
    expect(later.skippedBeforeStart).toBe(1);
  });

  it("a midnight-UTC posting keeps its date in a US time zone", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const { checking } = accounts();
    expect(transactionsFor(checking, link(checking)).transactions[0].date).toBe("2026-11-03");
  });

  it("externalIds stay unique when two accounts reuse a transaction id", () => {
    const { checking, card } = accounts();
    const a = transactionsFor(checking, link(checking)).transactions.find((t) => t.raw.id === "T1001")!;
    const b = transactionsFor(card, link(card, { accountType: "credit_card" })).transactions.find((t) => t.raw.id === "T1001")!;
    expect(a.externalId).toBe(`${FIXTURE_IDS.checking}:T1001`);
    expect(b.externalId).toBe(`${FIXTURE_IDS.card}:T1001`);
  });

  it("transfer rules follow the account type, and the memo counts too", () => {
    const { checking } = accounts();
    const one = (description: string, accountType: AccountLink["accountType"], memo?: string) => {
      checking.transactions = [{ id: "X", posted: at("2026-11-02T00:00:00Z"), amount: "-10.00", description, pending: false, ...(memo ? { memo } : {}) }];
      return transactionsFor(checking, link(checking, { accountType })).transactions[0].isTransfer;
    };
    expect(one("INSURANCE CO AUTOPAY", "checking")).toBe(false); // a bill, not a card payment
    expect(one("INSURANCE CO AUTOPAY", "credit_card")).toBe(true); // card-side rule, as the CSV presets do
    expect(one("CHASE CREDIT CRD AUTOPAY", "savings")).toBe(true);
    expect(one("Transfer to Savings", "hysa")).toBe(true);
    expect(one("Payment", "credit_card", "AUTOMATIC PAYMENT - THANK YOU")).toBe(true);
    expect(one("COFFEE SHOP", "credit_card")).toBe(false);
  });

  it("an unreadable amount is reported and the rest still map", () => {
    const { checking } = accounts();
    checking.transactions[1].amount = "12,00";
    const r = transactionsFor(checking, link(checking));
    expect(r.transactions.map((t) => t.raw.id)).toEqual(["T1001", "T1003"]);
    expect(r.errors).toEqual([expect.objectContaining({ rowNumber: 2, reason: 'Invalid amount "12,00"' })]);
  });

  it("a repeated transaction id is kept once", () => {
    const { checking } = accounts();
    checking.transactions.push({ ...checking.transactions[0] });
    const r = transactionsFor(checking, link(checking));
    expect(r.transactions.filter((t) => t.raw.id === "T1001")).toHaveLength(1);
    expect(r.skippedDuplicates).toBe(1);
  });

  it("falls back to payee or memo when the description is empty", () => {
    const { checking } = accounts();
    checking.transactions = [{ id: "X", posted: at("2026-11-02T00:00:00Z"), amount: "-1.00", description: "", payee: "Corner Bistro", pending: false }];
    expect(transactionsFor(checking, link(checking)).transactions[0]).toMatchObject({ description: "Corner Bistro", merchant: "Corner Bistro" });
  });

  it("flags a non-USD account instead of syncing it", () => {
    const { euro } = accounts();
    const r = transactionsFor(euro, link(euro));
    expect(r.transactions).toEqual([]);
    expect(r.accountError).toBe('"Travel Euro Account" is not in US dollars (currency: EUR), so its transactions were not synced.');
    euro.currency = "usd";
    expect(transactionsFor(euro, link(euro)).accountError).toBeNull();
    euro.currency = "";
    expect(transactionsFor(euro, link(euro)).accountError).toMatch(/none given/);
  });

  it("refuses a mismatched link, a balance-only type, or a bad cut-over date", () => {
    const { checking, retirement } = accounts();
    expect(() => transactionsFor(checking, link(retirement))).toThrow(/different SimpleFIN account/);
    expect(() => transactionsFor(retirement, link(retirement, { accountType: "401k" }))).toThrow(/balances only/);
    expect(() => transactionsFor(checking, link(checking, { transactionsFrom: "11/05/2026" }))).toThrow(/YYYY-MM-DD/);
  });
});

describe("balances", () => {
  it("assets as-is, liabilities positive when owed, flipSign inverts", () => {
    vi.stubEnv("TZ", "UTC");
    const { checking, card, retirement, euro } = accounts();
    expect(balanceCentsFor(checking, { isLiability: false, flipSign: false })).toEqual({ balanceCents: 245017, asOf: "2026-11-30", currency: "USD" });
    expect(balanceCentsFor(retirement, { isLiability: false, flipSign: false }).balanceCents).toBe(4821055);
    expect(balanceCentsFor(card, { isLiability: true, flipSign: false }).balanceCents).toBe(51234);
    expect(balanceCentsFor(card, { isLiability: true, flipSign: true }).balanceCents).toBe(-51234);
    card.balance = "512.34"; // an institution that reports the amount owed as positive
    expect(balanceCentsFor(card, { isLiability: true, flipSign: true }).balanceCents).toBe(51234);
    card.balance = "0.00";
    expect(Object.is(balanceCentsFor(card, { isLiability: true, flipSign: false }).balanceCents, 0)).toBe(true);
    expect(balanceCentsFor(euro, { isLiability: false, flipSign: false }).currency).toBe("EUR");
  });
  it("asOf is the local date of balance-date, or null when it's 0", () => {
    const { checking } = accounts();
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    expect(balanceCentsFor(checking, { isLiability: false, flipSign: false }).asOf).toBe("2026-12-01");
    checking.balanceDate = 0;
    expect(balanceCentsFor(checking, { isLiability: false, flipSign: false }).asOf).toBeNull();
  });
  it("throws on an unreadable balance", () => {
    const { checking } = accounts();
    checking.balance = "n/a";
    expect(() => balanceCentsFor(checking, { isLiability: false, flipSign: false })).toThrow(/Invalid amount/);
  });
  it("suggests flipping only for a liability reported as a positive balance", () => {
    expect(suggestedFlipSign(-51234, true)).toBe(false);
    expect(suggestedFlipSign(51234, true)).toBe(true);
    expect(suggestedFlipSign(0, true)).toBe(false);
    expect(suggestedFlipSign(-100, false)).toBe(false);
    expect(suggestedFlipSign(100, false)).toBe(false);
  });
});

describe("account types", () => {
  it("only bank and card accounts sync transactions", () => {
    expect([...TRANSACTION_TYPES]).toEqual(["checking", "savings", "hysa", "credit_card"]);
    expect(ACCOUNT_TYPES.filter((t) => !syncsTransactions(t))).toEqual(["brokerage", "hsa", "401k", "roth_ira", "loan", "asset"]);
  });
  it("registers as a simplefin importer", () => {
    expect(simplefinImporter).toEqual({ id: "simplefin", label: "SimpleFIN Bridge", source: "simplefin" });
  });
});
