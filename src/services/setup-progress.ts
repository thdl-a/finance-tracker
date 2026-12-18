/** Guided setup: the steps in order, and which are done (something added) or skipped ("doesn't apply"). */
import type { DB } from "@/db/client";
import { housing, skippedFields } from "@/db/schema";
import {
  applies,
  FIELD_KINDS,
  fieldsFor,
  hasValue,
  missingFields,
  recordIdOf,
  recordNameOf,
  skipKey,
  type FieldContext,
  type FieldKind,
  type FieldRecords,
  type PlanImpact,
} from "@/core/setup-fields";
import { loadOverview } from "./overview";
import { loadSetupMode, loadSkippedSteps } from "./plan";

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

/**
 * Quick setup: only what the plan needs to say what to pay and when. Retirement and goals wait for
 * later (they get what's left over), as does every detail past each record's first screens.
 */
export const QUICK_STEPS: readonly DataStepId[] = ["accounts", "income", "housing", "cards", "loans", "recurring"];

/** One empty field of one record: shown under "Still to add", linking to that field in its edit form. */
export interface StillToAdd {
  kind: FieldKind;
  /** The record's id as skips store it (a retirement account's account id). */
  id: number;
  /** The record's name, e.g. "Chase Freedom ••1234". */
  name: string;
  field: string;
  label: string;
  step: DataStepId;
  planImpact: PlanImpact;
  href: string;
}

/** One field marked "doesn't apply", for Review's Skipped list (with Undo). */
export interface SkippedField {
  kind: FieldKind;
  id: number;
  name: string;
  field: string;
  label: string;
  step: DataStepId;
}

export interface SetupProgress {
  /** Quick setup was chosen. */
  quick: boolean;
  /** The steps setup goes through, in order: QUICK_STEPS in quick setup, else every data step. */
  flow: DataStepId[];
  /** Quick setup's steps for later (retirement, goals) with nothing added and not skipped. */
  later: DataStepId[];
  /** Items added per step. */
  counts: Record<DataStepId, number>;
  skipped: DataStepId[];
  /** Steps of `flow` with something added or marked "doesn't apply". */
  doneCount: number;
  /** Steps to do. Review isn't one: it's the last look over them, so "Step 3 of 8" and "7 of 8 done" agree. */
  totalCount: number;
  complete: boolean;
  /** First step that's neither done nor skipped (null when complete). */
  nextStep: DataStepId | null;
  /** Fields left empty and not skipped: high plan impact first, then in step order. Skipped steps have none. */
  stillToAdd: StillToAdd[];
  /** `stillToAdd` per step. */
  laterCount: Record<DataStepId, number>;
  /** Fields marked "doesn't apply", in step order (not for skipped steps, or fields that no longer apply or have a value). */
  skippedFields: SkippedField[];
}

const DATA_STEPS = SETUP_STEPS.map((s) => s.id).filter((id): id is DataStepId => id !== "review");

/** Where a field is filled in: its record's full edit form with the field focused (housing has one record: `edit=1`). */
function fieldHref(kind: FieldKind, step: DataStepId, editKey: number, field: string) {
  if (kind === "housing") return `/setup?step=${step}&edit=1&field=${encodeURIComponent(field)}`;
  return `/setup?step=${step}&edit=${editKey}&field=${encodeURIComponent(field)}#item-${editKey}`;
}

export async function loadSetupProgress(db: DB, o?: Awaited<ReturnType<typeof loadOverview>>): Promise<SetupProgress> {
  const [ov, skippedRaw, housingRows, skipRows, mode] = await Promise.all([
    o ?? loadOverview(db),
    loadSkippedSteps(db),
    db.select().from(housing).limit(1),
    db.select().from(skippedFields),
    loadSetupMode(db),
  ]);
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
  const quick = mode === "quick";
  const ids = DATA_STEPS;
  const flow = quick ? [...QUICK_STEPS] : [...ids];
  const skipped = ids.filter((id) => skippedRaw.includes(id));
  const done = flow.filter((id) => counts[id] > 0 || skipped.includes(id));
  const later = ids.filter((id) => !flow.includes(id) && counts[id] === 0 && !skipped.includes(id));

  // ---- field-level: Still to add and Skipped
  const records: { [K in FieldKind]: FieldRecords[K][] } = {
    account: ov.bankAccounts,
    income: ov.income,
    housing: housingRows,
    card: ov.cards,
    loan: ov.loans,
    retirement: ov.retirement,
    // A paused bill isn't in the plan, so nothing about it is missing.
    recurring: ov.recurring.filter((r) => r.active),
    goal: ov.goals,
  };
  const ctx: FieldContext = { cardAccountIds: new Set(ov.cards.map((c) => c.accountId)) };
  const skipSet = new Set(skipRows.map((r) => skipKey(r.kind as FieldKind, r.recordId, r.field)));
  const stillToAdd: StillToAdd[] = [];
  const skippedList: SkippedField[] = [];

  const collect = <K extends FieldKind>(kind: K) => {
    const fields = fieldsFor(kind);
    if (fields.length === 0 || skipped.includes(fields[0].step)) return;
    for (const r of records[kind]) {
      const id = recordIdOf(kind, r);
      const name = recordNameOf(kind, r);
      for (const f of missingFields(kind, r, skipSet, ctx)) {
        stillToAdd.push({ kind, id, name, field: f.field, label: f.label, step: f.step, planImpact: f.planImpact, href: fieldHref(kind, f.step, id, f.field) });
      }
      for (const f of fields) {
        if (skipSet.has(skipKey(kind, id, f.field)) && applies(f, r, ctx) && !hasValue(f, r)) {
          skippedList.push({ kind, id, name, field: f.field, label: f.label, step: f.step });
        }
      }
    }
  };
  // FIELD_KINDS is in step order, so the stable sort below keeps step order within each impact.
  for (const kind of FIELD_KINDS) collect(kind);
  stillToAdd.sort((a, b) => (a.planImpact === b.planImpact ? 0 : a.planImpact === "high" ? -1 : 1));

  const laterCount = Object.fromEntries(ids.map((id) => [id, 0])) as Record<DataStepId, number>;
  for (const s of stillToAdd) laterCount[s.step]++;

  return {
    quick,
    flow,
    later,
    counts,
    skipped,
    doneCount: done.length,
    totalCount: flow.length,
    complete: done.length === flow.length,
    nextStep: flow.find((id) => !done.includes(id)) ?? null,
    stillToAdd,
    laterCount,
    skippedFields: skippedList,
  };
}
