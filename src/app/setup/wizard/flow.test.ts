import { describe, expect, it } from "vitest";
import { FIELD_KINDS, fieldsFor, type SetupField } from "@/core/setup-fields";
import type { Overview } from "@/services/overview";
import { controlsFor, SCREENS, screenFields, screensOf } from "./flow";
import { wizardInput } from "./inputs";

const o = { accounts: [], bankAccounts: [], products: [], loans: [] } as unknown as Overview;
const field = (kind: (typeof FIELD_KINDS)[number], name: string) => fieldsFor(kind).find((f) => f.field === name) as SetupField;

describe("setup wizard flow", () => {
  it("every registry field is on a titled screen and has an input", () => {
    for (const kind of FIELD_KINDS) {
      for (const f of fieldsFor(kind)) {
        expect(SCREENS[kind][f.screen], `${kind}.${f.field} screen ${f.screen}`).toBeDefined();
        // The special-rate screen has its own form.
        if (kind === "card" && f.field === "promoKind") continue;
        expect(() => wizardInput(kind, f as never, {}, o), `${kind}.${f.field}`).not.toThrow();
      }
    }
  });

  it("every screen asks at most 4 questions of any one record", () => {
    const ctx = { cardAccountIds: new Set<number>() };
    const samples: { [K in (typeof FIELD_KINDS)[number]]: object[] } = {
      account: [{ type: "checking" }, { type: "hysa" }],
      income: [{}],
      housing: [{ mode: "rent" }, { mode: "own", mortgageLoanId: null, escrowMonthlyCents: null }],
      card: [{ promotions: [], account: {} }],
      loan: [{ loanType: "student", studentLoanKind: "federal", account: {} }, { loanType: "auto", account: {} }],
      retirement: [{ account: { type: "401k" }, matchRate: 0.5, vestingSchedule: "cliff" }, { account: { type: "roth_ira" } }],
      recurring: [{ frequency: "monthly", paidWithAccountId: null }],
      goal: [{}],
    };
    for (const kind of FIELD_KINDS) {
      for (const sample of samples[kind]) {
        for (const screen of Object.keys(SCREENS[kind]).map(Number)) {
          const n = screenFields(kind, screen, sample as never, ctx).length;
          // The paycheck breakdown is one pay stub, read top to bottom.
          // The paycheck breakdown, and a bill's one screen, are better asked together.
          if ((kind === "income" && screen === 5) || (kind === "recurring" && screen === 1)) continue;
          expect(n, `${kind} screen ${screen} for ${JSON.stringify(sample)}`).toBeLessThanOrEqual(4);
        }
      }
    }
  });

  it("a new record starts with its first screen only", () => {
    for (const kind of FIELD_KINDS) expect(screensOf(kind, undefined, { cardAccountIds: new Set() })).toEqual([1]);
  });

  it("offers Add later and Skip only where they make sense", () => {
    // Names, types and the balance a record is saved with: neither.
    expect(controlsFor("card", field("card", "last4"))).toEqual({ canLater: false, canSkip: false });
    expect(controlsFor("card", field("card", "balance"))).toEqual({ canLater: false, canSkip: false });
    expect(controlsFor("income", field("income", "net"))).toEqual({ canLater: false, canSkip: false });
    // The plan needs it: later, never skipped.
    expect(controlsFor("card", field("card", "apr"))).toEqual({ canLater: true, canSkip: false });
    expect(controlsFor("loan", field("loan", "payment"))).toEqual({ canLater: true, canSkip: false });
    // Can not apply (a charge card has no preset limit).
    expect(controlsFor("card", field("card", "limit"))).toEqual({ canLater: true, canSkip: true });
    // Optional extras: an empty field already means "none".
    expect(controlsFor("card", field("card", "annualFee"))).toEqual({ canLater: false, canSkip: false });
  });
});
