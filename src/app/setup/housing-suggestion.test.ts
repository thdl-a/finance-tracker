import { describe, expect, it } from "vitest";
import { suggestHousing } from "./housing-suggestion";
import { billPayOptions } from "./shared";

type O = Parameters<typeof suggestHousing>[0];
const accounts = [
  { id: 1, name: "Checking", type: "checking" },
  { id: 2, name: "Savings", type: "hysa" },
  { id: 3, name: "Visa", type: "credit_card" },
  { id: 4, name: "Student loan", type: "loan" },
  { id: 5, name: "Roth IRA", type: "roth_ira" },
];
const o = (recurring: object[], loans: object[] = []) => ({ accounts, recurring, loans }) as unknown as O;
const rent = { name: "Rent", kind: "bill", active: true, amountCents: 165_000, frequency: "monthly", paidWithAccountId: 1 };

describe("suggestHousing", () => {
  it("a Rent bill: rent, with its amount and account so saving updates that bill", () => {
    expect(suggestHousing(o([rent]))).toEqual({
      mode: "rent",
      values: { mode: "rent", rent: "1650.00", paidWithAccountId: "1" },
      because: { kind: "bill", name: "Rent", amountCents: 165_000, paidWith: "Checking" },
    });
  });
  it("another name only picks the answer; a paused bill or renter's insurance picks nothing", () => {
    expect(suggestHousing(o([{ ...rent, name: "Apartment rent" }]))?.values).toEqual({ mode: "rent" });
    expect(suggestHousing(o([{ ...rent, active: false }, { ...rent, name: "Renter's insurance" }]))).toBeNull();
  });
  it("a mortgage: own, linked when there's just one", () => {
    const m = { id: 7, loanType: "mortgage", account: { name: "Home loan", balanceCents: 1 } };
    expect(suggestHousing(o([], [m]))?.values).toEqual({ mode: "own", mortgageLoanId: "7" });
    expect(suggestHousing(o([], [m, { ...m, id: 8 }]))?.values).toEqual({ mode: "own" });
  });
});

describe("billPayOptions", () => {
  const names = (current?: number | null) => billPayOptions(o([]), current).map(([, name]) => name);
  it("offers bank accounts and cards only", () => {
    expect(names()).toEqual(["—", "Checking", "Savings", "Visa"]);
  });
  it("keeps what a bill already points to, even a closed account", () => {
    expect(names(5)).toEqual(["—", "Checking", "Savings", "Visa", "Roth IRA"]);
    expect(names(99)).toEqual(["—", "Checking", "Savings", "Visa", "An account you closed"]);
  });
});
