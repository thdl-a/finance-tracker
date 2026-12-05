/** Guided setup: the steps in order, and which are done (something added) or skipped ("doesn't apply"). */
import type { DB } from "@/db/client";
import { housing } from "@/db/schema";
import { loadOverview } from "./overview";
import { loadSkippedSteps } from "./plan";

/** Order matters: accounts come first so later steps (paid with / deposited into) have something to pick. */
export const SETUP_STEPS = [
  { id: "accounts", title: "Bank accounts" },
  { id: "income", title: "Income" },
  { id: "housing", title: "Housing" },
  { id: "cards", title: "Credit cards" },
  { id: "loans", title: "Loans" },
  { id: "retirement", title: "Retirement" },
  { id: "recurring", title: "Bills & subscriptions" },
  // Last: goals get what's left once every cost is entered.
  { id: "goals", title: "Savings goals" },
  { id: "review", title: "Review" },
] as const;
export type SetupStepId = (typeof SETUP_STEPS)[number]["id"];
export type DataStepId = Exclude<SetupStepId, "review">;

export interface SetupProgress {
  /** Items added per step. */
  counts: Record<DataStepId, number>;
  skipped: DataStepId[];
  /** Steps with something added or marked "doesn't apply". */
  doneCount: number;
  totalCount: number;
  complete: boolean;
  /** First step that's neither done nor skipped (null when complete). */
  nextStep: DataStepId | null;
}

export async function loadSetupProgress(db: DB, o?: Awaited<ReturnType<typeof loadOverview>>): Promise<SetupProgress> {
  const [ov, skippedRaw, housingRows] = await Promise.all([o ?? loadOverview(db), loadSkippedSteps(db), db.select({ id: housing.id }).from(housing).limit(1)]);
  const counts: Record<DataStepId, number> = {
    accounts: ov.bankAccounts.length,
    income: ov.income.length,
    housing: housingRows.length,
    cards: ov.cards.length,
    loans: ov.loans.length,
    retirement: ov.retirement.length,
    recurring: ov.recurring.length,
    goals: ov.goals.length,
  };
  const ids = SETUP_STEPS.map((s) => s.id).filter((id): id is DataStepId => id !== "review");
  const skipped = ids.filter((id) => skippedRaw.includes(id));
  const done = ids.filter((id) => counts[id] > 0 || skipped.includes(id));
  return {
    counts,
    skipped,
    doneCount: done.length,
    totalCount: ids.length,
    complete: done.length === ids.length,
    nextStep: ids.find((id) => !done.includes(id)) ?? null,
  };
}
