/**
 * The setup wizard's flow: for each kind of record, its screens (from the field registry), their titles,
 * and the links between them. A screen with no question that applies to the record is passed over.
 */
import { applies, fieldsFor, type FieldContext, type FieldKind, type FieldRecords, type SetupField } from "@/core/setup-fields";
import type { DataStepId, SetupStepId } from "@/services/setup-progress";

export interface ScreenInfo {
  title: string;
  /** "You'll need: …" */
  need?: string;
}

export const SCREENS: { [K in FieldKind]: Record<number, ScreenInfo> } = {
  account: {
    1: { title: "The account", need: "your banking app" },
    2: { title: "A few details" },
  },
  income: {
    1: { title: "Your pay", need: "a recent pay stub" },
    2: { title: "Paydays" },
    3: { title: "More about your pay" },
    4: { title: "Paydays in detail" },
    5: { title: "What comes out of each paycheck", need: "a recent pay stub" },
  },
  housing: {
    1: { title: "Rent or own?" },
    2: { title: "What you pay", need: "your lease or mortgage statement" },
    3: { title: "The rest of your housing costs" },
    4: { title: "Your home's value, taxes and insurance", need: "your tax and insurance bills" },
  },
  card: {
    1: { title: "The card", need: "your card's app or latest statement" },
    2: { title: "Paying it", need: "your latest statement" },
    3: { title: "Your last statement", need: "your latest statement" },
    4: { title: "How you pay it" },
    5: { title: "Special rate" },
    6: { title: "Card details" },
  },
  loan: {
    1: { title: "The loan", need: "your loan statement or website" },
    2: { title: "Payments" },
    3: { title: "Interest" },
    4: { title: "Student loan details", need: "studentaid.gov or your servicer's website" },
    5: { title: "More details" },
  },
  retirement: {
    1: { title: "The account", need: "your 401(k) or IRA website" },
    2: { title: "What goes in" },
    3: { title: "More details" },
    4: { title: "Vesting", need: "your plan's summary" },
    5: { title: "Employer money" },
  },
  recurring: {
    1: { title: "The bill", need: "your last bill or receipt" },
    2: { title: "When and how it's paid" },
    3: { title: "More details" },
  },
  goal: {
    1: { title: "The goal" },
    2: { title: "Saving for it" },
  },
};

/** Each kind's setup step. */
export const STEP_OF: Record<FieldKind, DataStepId> = {
  account: "accounts",
  income: "income",
  housing: "housing",
  card: "cards",
  loan: "loans",
  retirement: "retirement",
  recurring: "recurring",
  goal: "goals",
};

/** What one record is called in "Add another …?" and "… added". */
export const NOUN: Record<FieldKind, string> = {
  account: "account",
  income: "income",
  housing: "housing",
  card: "card",
  loan: "loan",
  retirement: "retirement account",
  recurring: "bill",
  goal: "goal",
};

/**
 * Values a record can't be saved without, so the wizard doesn't offer "Add later" for them on the
 * screen that adds it: a balance, and take-home pay (the plan starts from it).
 */
const NEEDED_TO_SAVE = new Set(["account.balance", "card.balance", "income.net", "loan.balance", "retirement.balance"]);

/** The questions on one screen; with a record, only those that apply to it. */
export function screenFields<K extends FieldKind>(kind: K, screen: number, record: FieldRecords[K] | undefined, ctx: FieldContext): SetupField<K>[] {
  return fieldsFor(kind).filter((f) => f.screen === screen && (!record || applies(f, record, ctx)));
}

/** The record's screens, in order (a new record only has screen 1 until it's saved). */
export function screensOf<K extends FieldKind>(kind: K, record: FieldRecords[K] | undefined, ctx: FieldContext): number[] {
  if (!record) return [1];
  const all = Object.keys(SCREENS[kind]).map(Number).sort((a, b) => a - b);
  return all.filter((n) => screenFields(kind, n, record, ctx).length > 0);
}

/** Whether a question gets "Add later" / "Skip" under it. */
export function controlsFor(kind: FieldKind, f: SetupField): { canLater: boolean; canSkip: boolean } {
  // Only fields reminded when empty: names and types are always given, and an empty optional field just means "none".
  if (!f.remind || NEEDED_TO_SAVE.has(`${kind}.${f.field}`)) return { canLater: false, canSkip: false };
  return { canLater: true, canSkip: f.skippable };
}

export const stepUrl = (step: SetupStepId, params: Record<string, string | number | undefined> = {}) => {
  const q = new URLSearchParams({ step });
  for (const [k, v] of Object.entries(params)) if (v !== undefined) q.set(k, String(v));
  return `/setup?${q.toString()}`;
};
