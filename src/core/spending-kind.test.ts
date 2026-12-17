import { describe, expect, it } from "vitest";
import { movedReasons, type KindContext, type KindTxn } from "./spending-kind";

// Accounts: 1 checking, 2 second checking, 3 credit card, 4 another credit card, 5 savings.
const ctx = (over: Partial<KindContext> = {}): KindContext => ({
  accountTypes: new Map([
    [1, "checking"],
    [2, "checking"],
    [3, "credit_card"],
    [4, "credit_card"],
    [5, "savings"],
  ]),
  loanPayees: ["Riverbank Lending"],
  merchantRules: {},
  rowChoices: {},
  ...over,
});

let nextId = 1;
const txn = (date: string, amountCents: number, text: string, accountId: number, over: Partial<KindTxn> = {}): KindTxn => ({
  id: nextId++,
  date,
  amountCents,
  merchant: text,
  description: text,
  isTransfer: false,
  accountId,
  source: "simplefin",
  ...over,
});

const reasons = (txns: KindTxn[], c = ctx()) => {
  const m = movedReasons(txns, c);
  return txns.map((t) => m.get(t.id) ?? null);
};

describe("what counts as spending", () => {
  it("keeps purchases and card refunds as spending", () => {
    expect(reasons([txn("2027-01-05", 4_250, "GREENLEAF MARKET", 3), txn("2027-01-06", -1_999, "SHOP REFUND", 3)])).toEqual([null, null]);
  });

  it("leaves out money coming into a bank account (pay, cash back)", () => {
    expect(reasons([txn("2027-01-15", -185_000, "ACME WIDGETS PAYROLL", 1), txn("2027-01-15", -2_500, "CARD REWARDS DIRECTDEP", 5)])).toEqual(["money_in", "money_in"]);
  });

  it("leaves out a balance transfer, a card payment and a student loan payment by their wording", () => {
    expect(
      reasons([
        txn("2027-01-08", 500_000, "BAL XFR. EXAMPLE BANK", 4),
        txn("2027-01-09", 12_000, "Payment to Example card ending in 1234 01/09", 1),
        txn("2027-01-10", 20_000, "DEPT EDUCATION STUDENT LN", 1),
      ]),
    ).toEqual(["balance_transfer", "card_payment", "loan_payment"]);
  });

  it("leaves out a payment to one of your own loans by the lender's name", () => {
    expect(reasons([txn("2027-01-10", 30_000, "RIVERBANK LENDING ACH", 1)])).toEqual(["loan_payment"]);
  });

  it("pairs money out of one bank account with the same amount into another within 3 days", () => {
    const out = txn("2027-01-11", 50_000, "Zelle payment to SAM", 2);
    const into = txn("2027-01-13", -50_000, "ZELLE RECEIVED SAM", 1);
    const tooLate = txn("2027-01-20", 7_500, "Zelle payment to PAT", 2);
    const other = txn("2027-01-25", -7_500, "ZELLE RECEIVED PAT", 1);
    expect(reasons([out, into, tooLate, other])).toEqual(["own_accounts", "own_accounts", null, "money_in"]);
  });

  it("does not pair a card purchase with money coming in elsewhere", () => {
    expect(reasons([txn("2027-01-11", 5_000, "DINER", 3), txn("2027-01-11", -5_000, "ZELLE RECEIVED FRIEND", 1)])).toEqual([null, "money_in"]);
  });

  it("pairs each row once", () => {
    const a = txn("2027-01-11", 2_000, "TRANSFER OUT", 1, { description: "ONLINE MOVE" });
    const b = txn("2027-01-11", 2_000, "MOVE OUT", 1);
    const c = txn("2027-01-12", -2_000, "MOVE IN", 5);
    const r = reasons([a, b, c]);
    expect(r.filter((x) => x === "own_accounts")).toHaveLength(2);
  });

  it("follows marked transfers, merchant rules and your choice on a row", () => {
    const marked = txn("2027-01-02", 9_900, "AUTOPAY", 1, { isTransfer: true });
    const ruled = txn("2027-01-03", 4_000, "CASH APP", 1);
    const forced = txn("2027-01-04", 20_000, "DEPT EDUCATION STUDENT LN", 1);
    const left = txn("2027-01-05", 1_500, "BAKERY", 3);
    const c = ctx({ merchantRules: { "cash app": "not_spending" }, rowChoices: { [forced.id]: "spending", [left.id]: "moved" } });
    expect(reasons([marked, ruled, forced, left], c)).toEqual(["transfer", "not_spending", null, "marked"]);
  });

  it("counts what you typed in yourself, even a negative amount", () => {
    expect(reasons([txn("2027-01-05", -3_000, "Returned shoes", 1, { source: "manual" })])).toEqual([null]);
  });
});
