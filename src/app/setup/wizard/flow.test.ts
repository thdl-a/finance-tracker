import { describe, expect, it } from "vitest";
import { FIELD_KINDS, fieldsFor, type SetupField } from "@/core/setup-fields";
import type { Overview } from "@/services/overview";
import { controlsFor, nextAfter, prevBefore, QUICK_SCREENS, SCREENS, screenFields, screensOf } from "./flow";
import { QUICK_STEPS } from "@/services/setup-progress";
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

describe("quick setup", () => {
  const ctx = { cardAccountIds: new Set<number>() };
  it("asks only what the plan needs: every high-impact question is on a quick screen", () => {
    for (const kind of FIELD_KINDS) {
      const quick = QUICK_SCREENS[kind];
      if (!quick) continue;
      for (const f of fieldsFor(kind)) if (f.planImpact === "high") expect(quick, `${kind}.${f.field}`).toContain(f.screen);
    }
    // A card: what it is and its balance, then due day and APR. Statement, fees and the rest wait.
    const card = { promotions: [], account: {} } as never;
    expect(screensOf("card", card, ctx, true)).toEqual([1, 2]);
    expect(screensOf("card", card, ctx, false).length).toBeGreaterThan(2);
    // Not part of quick setup: a retirement account keeps all its screens when added later.
    const k401 = { account: { type: "401k" }, matchRate: 0.5, vestingSchedule: "cliff" } as never;
    expect(screensOf("retirement", k401, ctx, true)).toEqual(screensOf("retirement", k401, ctx, false));
    expect(QUICK_STEPS).not.toContain("retirement");
  });

  it("goes through its steps, then straight to the plan", () => {
    const quick = { quick: true, flow: [...QUICK_STEPS] };
    expect(nextAfter("cards", quick)).toMatchObject({ href: "/setup?step=loans", plan: false });
    expect(nextAfter("loans", quick).href).toBe("/setup?step=recurring");
    expect(nextAfter("recurring", quick)).toMatchObject({ href: "/", plan: true });
    expect(nextAfter("retirement", quick).href).toBe("/setup?step=review");
    expect(prevBefore("recurring", quick)).toBe("loans");
    expect(prevBefore("accounts", quick)).toBeUndefined();
    const full = { quick: false, flow: ["accounts", "income", "housing", "cards", "loans", "retirement", "recurring", "goals"] as never };
    expect(nextAfter("loans", full).href).toBe("/setup?step=retirement");
    expect(nextAfter("goals", full).href).toBe("/setup?step=review");
  });
});
