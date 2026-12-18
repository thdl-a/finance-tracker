/**
 * The setup wizard's flow: for each kind of record, its screens (from the field registry), their titles,
 * and the links between them. A screen with no question that applies to the record is passed over.
 */
import { applies, fieldsFor, type FieldContext, type FieldKind, type FieldRecords, type SetupField } from "@/core/setup-fields";
import { SETUP_STEPS, type DataStepId, type SetupProgress, type SetupStepId } from "@/services/setup-progress";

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
  },
  goal: {
    1: { title: "The goal" },
    2: { title: "Saving for it" },
  },
};

/**
 * Quick setup's screens per kind: just what the plan needs (a card's balance, due day and APR; pay,
 * how often and the next payday). The rest waits under "Still to add". Kinds not listed (retirement,
 * goals) aren't part of quick setup and keep every screen when added later.
 */
export const QUICK_SCREENS: Partial<Record<FieldKind, readonly number[]>> = {
  account: [1],
  income: [1, 2],
  housing: [1, 2],
  card: [1, 2],
  loan: [1, 2],
  recurring: [1],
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

/** The record's screens, in order (a new record only has screen 1 until it's saved). Quick setup: only its screens. */
export function screensOf<K extends FieldKind>(kind: K, record: FieldRecords[K] | undefined, ctx: FieldContext, quick = false): number[] {
  if (!record) return [1];
  const only = quick ? QUICK_SCREENS[kind] : undefined;
  const all = Object.keys(SCREENS[kind]).map(Number).sort((a, b) => a - b);
  return all.filter((n) => (!only || only.includes(n)) && screenFields(kind, n, record, ctx).length > 0);
}

type Flow = Pick<SetupProgress, "quick" | "flow">;
const titleOf = (id: SetupStepId) => SETUP_STEPS.find((s) => s.id === id)!.title;

/**
 * Where "Continue" goes after a step: the next step setup goes through. After quick setup's last step,
 * straight to the plan; from a step quick setup leaves for later, to Review.
 */
export function nextAfter(step: SetupStepId, p: Flow): { href: string; title: string; plan: boolean } {
  const order: SetupStepId[] = [...p.flow, "review"];
  const i = order.indexOf(step);
  if (p.quick && step === p.flow[p.flow.length - 1]) return { href: "/", title: "your plan", plan: true };
  const next = i < 0 || i + 1 >= order.length ? "review" : order[i + 1];
  return { href: stepUrl(next), title: titleOf(next), plan: false };
}

/** The step before this one in setup's flow (none for the first; Review for a step left for later). */
export function prevBefore(step: SetupStepId, p: Flow): SetupStepId | undefined {
  const order: SetupStepId[] = [...p.flow, "review"];
  const i = order.indexOf(step);
  if (i < 0) return "review";
  return i > 0 ? order[i - 1] : undefined;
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
