import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIELD_KINDS, fieldsFor, missingFields, recordIdOf, skipKey, type FieldRecords } from "./setup-fields";

const srcDir = path.resolve(import.meta.dirname, "..");
const tsxUnder = (dir: string) =>
  (readdirSync(path.join(srcDir, dir), { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx")).map((f) => path.join(srcDir, dir, f));
/** Every `name="…"` in the setup forms (and the shared field components they use). */
const formNames = new Set(
  [...tsxUnder("app/setup"), ...tsxUnder("components")].flatMap((p) => [...readFileSync(p, "utf8").matchAll(/\bname="([A-Za-z0-9_]+)"/g)].map((m) => m[1])),
);

// Records with only what the registry reads; the rest of the Overview shape doesn't matter here.
const card = (over: Partial<FieldRecords["card"]> = {}) =>
  ({
    id: 7,
    accountId: 70,
    last4: "1234",
    cardProductId: null,
    apr: 0.2499,
    creditLimitCents: 500_000,
    dueDay: 15,
    statementDay: 20,
    statementBalanceCents: 10_000,
    statementFeesCents: null,
    autopay: false,
    payStrategySetting: "auto",
    extraPaymentCents: null,
    openedOn: "2020-01-01",
    annualFeeMonth: null,
    annualFeeCents: null,
    promotions: [],
    account: { name: "Freedom", balanceCents: 10_000, asOf: "2026-12-01" },
    ...over,
  }) as unknown as FieldRecords["card"];

const loan = (over: Partial<FieldRecords["loan"]> = {}) =>
  ({
    id: 3,
    accountId: 30,
    loanType: "auto",
    rate: 0.05,
    monthlyPaymentCents: 30_000,
    dueDay: 1,
    studentLoanKind: null,
    federalLoanType: null,
    repaymentPlan: null,
    pursuingPslf: false,
    extraPaymentCents: 0,
    termMonths: null,
    rateType: null,
    account: { name: "Car", institution: null, balanceCents: 900_000, asOf: "2026-12-01" },
    ...over,
  }) as unknown as FieldRecords["loan"];

const fieldsOf = (list: { field: string }[]) => list.map((f) => f.field);

describe("setup field registry", () => {
  it("names a real input of the full edit forms for every field", () => {
    for (const kind of FIELD_KINDS) {
      for (const f of fieldsFor(kind)) expect(formNames, `${kind}.${f.field}`).toContain(f.field);
    }
  });

  it("has unique fields per kind, a label, a screen, and no Skip on identity fields", () => {
    for (const kind of FIELD_KINDS) {
      const names = fieldsFor(kind).map((f) => f.field);
      expect(new Set(names).size, kind).toBe(names.length);
      for (const f of fieldsFor(kind)) {
        expect(f.kind).toBe(kind);
        expect(f.label.length).toBeGreaterThan(0);
        expect(f.screen).toBeGreaterThanOrEqual(1);
      }
    }
    for (const [kind, field] of [["card", "last4"], ["account", "name"], ["account", "type"], ["loan", "loanType"], ["recurring", "amount"], ["card", "apr"]] as const) {
      expect(fieldsFor(kind).find((f) => f.field === field)?.skippable, `${kind}.${field}`).toBe(false);
    }
  });

  it("marks what changes what to pay, or when, as high impact", () => {
    const high = FIELD_KINDS.flatMap((k) => fieldsFor(k).filter((f) => f.planImpact === "high").map((f) => `${k}.${f.field}`));
    expect(high.sort()).toEqual(
      ["income.net", "income.nextPayday", "card.dueDay", "card.apr", "loan.payment", "loan.dueDay", "recurring.amount", "recurring.nextChargeOn", "housing.rent", "housing.mortgagePayment"].sort(),
    );
  });

  it("lists empty fields, and leaves out skipped ones", () => {
    const c = card({ apr: null, creditLimitCents: null });
    expect(fieldsOf(missingFields("card", c, new Set()))).toEqual(["apr", "limit"]);
    const skipped = new Set([skipKey("card", recordIdOf("card", c), "limit")]);
    expect(fieldsOf(missingFields("card", c, skipped))).toEqual(["apr"]);
    // A skip of another card's field doesn't count.
    expect(fieldsOf(missingFields("card", c, new Set([skipKey("card", 99, "limit")])))).toEqual(["apr", "limit"]);
  });

  it("never reminds about fields where empty means none", () => {
    expect(missingFields("card", card({ annualFeeCents: null, extraPaymentCents: null, statementFeesCents: null }), new Set())).toEqual([]);
  });

  it("asks student-loan questions only for student loans", () => {
    expect(missingFields("loan", loan(), new Set())).toEqual([]);
    expect(fieldsOf(missingFields("loan", loan({ loanType: "student" }), new Set()))).toEqual(["studentLoanKind", "repaymentPlan"]);
    expect(fieldsOf(missingFields("loan", loan({ loanType: "student", studentLoanKind: "federal" }), new Set()))).toEqual(["federalLoanType", "repaymentPlan"]);
    expect(fieldsOf(missingFields("loan", loan({ loanType: "student", studentLoanKind: "private" }), new Set()))).toEqual(["repaymentPlan"]);
  });

  it("asks rent questions when renting and home questions when owning", () => {
    const base = {
      id: 1,
      monthlyRentCents: null,
      rentersInsuranceMonthlyCents: null,
      leaseEndsOn: null,
      paidWithAccountId: null,
      mortgageLoanId: null,
      escrowMonthlyCents: null,
      propertyTaxAnnualCents: null,
      homeInsuranceAnnualCents: null,
      hoaMonthlyCents: null,
      homeValueAccountId: null,
      createdAt: "",
    };
    const rent = { ...base, mode: "rent" } as FieldRecords["housing"];
    const own = { ...base, mode: "own" } as FieldRecords["housing"];
    expect(fieldsOf(missingFields("housing", rent, new Set()))).toEqual(["rent", "paidWithAccountId", "rentersInsurance", "leaseEndsOn"]);
    expect(fieldsOf(missingFields("housing", own, new Set()))).toEqual(["mortgagePayment", "escrow", "homeValue", "propertyTax", "homeInsurance"]);
    // Tax and insurance are in the escrow payment once there is one.
    expect(fieldsOf(missingFields("housing", { ...own, escrowMonthlyCents: 40_000, mortgageLoanId: 2 }, new Set()))).toEqual(["homeValue"]);
  });

  it("asks 401(k) and Roth IRA questions by kind, keyed by the account id", () => {
    const base = {
      id: 5,
      accountId: 50,
      traditionalPct: null,
      rothPct: null,
      matchRate: null,
      matchUpToPct: null,
      annualContributionCents: null,
      goalCents: null,
      goalDate: null,
      expectedReturn: 0.07,
      vestedPct: null,
      vestingSchedule: null,
      vestingYears: null,
      vestingStartDate: null,
      employerBalanceCents: null,
    };
    const k401 = { ...base, account: { type: "401k", name: "401(k)", institution: null, balanceCents: 1, asOf: "2026-12-01" } } as unknown as FieldRecords["retirement"];
    const roth = { ...base, account: { type: "roth_ira", name: "Roth", institution: null, balanceCents: 1, asOf: "2026-12-01" } } as unknown as FieldRecords["retirement"];
    expect(recordIdOf("retirement", k401)).toBe(50);
    expect(fieldsOf(missingFields("retirement", k401, new Set()))).toEqual(["traditionalPct", "matchRate", "matchUpToPct", "vestingSchedule"]);
    // No match: nothing to vest, nothing to match up to.
    expect(fieldsOf(missingFields("retirement", { ...k401, matchRate: 0, traditionalPct: 0.05 }, new Set()))).toEqual([]);
    expect(fieldsOf(missingFields("retirement", roth, new Set()))).toEqual(["annualContribution"]);
  });

  it("doesn't ask a bill's date when it's monthly spending on a card", () => {
    const bill = { id: 2, name: "Gas", kind: "bill", amountCents: 5_000, frequency: "monthly", nextChargeOn: null, paidWithAccountId: 70, category: "gas", currency: "USD" } as unknown as FieldRecords["recurring"];
    const onCard = { cardAccountIds: new Set([70]) };
    expect(fieldsOf(missingFields("recurring", bill, new Set(), onCard))).toEqual([]);
    expect(fieldsOf(missingFields("recurring", { ...bill, frequency: "annual" }, new Set(), onCard))).toEqual(["nextChargeOn"]);
    expect(fieldsOf(missingFields("recurring", bill, new Set()))).toEqual(["nextChargeOn"]);
  });
});

describe("card open date reminder", () => {
  const open = (c: FieldRecords["card"]) => missingFields("card", c, new Set()).some((f) => f.field === "openedOn");

  it("is only listed for a card with a yearly fee (typed in, or from the card's terms)", () => {
    const base = { openedOn: null, annualFeeCents: null, product: undefined };
    expect(open(card(base))).toBe(false);
    expect(open(card({ ...base, product: { annualFeeCents: 0 } as never }))).toBe(false);
    expect(open(card({ ...base, product: { annualFeeCents: 15000 } as never }))).toBe(true);
    expect(open(card({ ...base, annualFeeCents: 9500 }))).toBe(true);
    // A waived fee typed as 0 beats the card's terms.
    expect(open(card({ ...base, annualFeeCents: 0, product: { annualFeeCents: 15000 } as never }))).toBe(false);
  });
});
