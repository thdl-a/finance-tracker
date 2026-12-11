"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { creditCards } from "@/db/schema";
import { eq } from "drizzle-orm";
import { bool, deleted, failure, int, money, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import { requireSession } from "@/server/auth";
import {
  accountFromForm,
  cardFromForm,
  cardPromotionFromForm,
  goalFromForm,
  housingFromForm,
  incomeFromForm,
  loanFromForm,
  payFieldsFromForm,
  recurringFromForm,
  retirementFromForm,
} from "@/server/setup-forms";
import {
  accountValues,
  cardValues,
  goalValues,
  housingValues,
  incomeValues,
  loanValues,
  recurringValues,
  retirementValues,
  toFormData,
  type FormValues,
} from "@/server/setup-form-values";
import { isFieldKind, type FieldKind } from "@/core/setup-fields";
import type { DB } from "@/db/client";
import { today } from "@/core/dates";
import { DEPOSIT_FIELD_NAMES } from "@/core/deposits";
import { loadHousing, saveHousing } from "@/services/housing";
import { loadOverview } from "@/services/overview";
import { addIraContribution } from "@/services/retirement";
import { addPromotionAction } from "./rewards";
import {
  addAccount,
  addCreditCard,
  addIncome,
  addLoan,
  addRecurring,
  addRetirementAccount,
  addSavingsGoal,
  deleteRecord,
  setFieldSkipped,
  updateAccount,
  updateBalances,
  updateCardSettings,
  updateCreditCard,
  updateIncome,
  updateLoan,
  updateRecurring,
  updateRetirementAccount,
  updateSavingsGoal,
  type DeletableKind,
} from "@/services/setup";

/** `id`: the saved record (as setup keys it). `href`: where the form goes next (wizard screens). */
export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

const SAVED = "saved. Changed your mind? Use Undo in the sidebar.";

// FormData parsing and plain-English errors live in @/server/form-data and @/server/setup-forms.
async function run(label: string, fn: () => Promise<unknown>): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: `${label} ${SAVED}` };
}

/** A form's hidden `id`: the record to update (for retirement accounts, the account id). None = add. */
const editId = (fd: FormData) => int(fd, "id");

const LABEL: Record<FieldKind, string> = {
  account: "Account",
  income: "Income",
  housing: "Housing",
  card: "Card",
  loan: "Loan",
  retirement: "Retirement account",
  recurring: "Bill or subscription",
  goal: "Goal",
};

/**
 * Add (no `id`) or update one setup record from its form. Returns the record's id as setup keys it:
 * the card or loan id, a retirement account's account id, the housing row's id.
 */
async function saveFromForm(db: DB, kind: FieldKind, fd: FormData): Promise<number> {
  const id = editId(fd);
  switch (kind) {
    case "income": {
      const v = incomeFromForm(fd);
      return id ? (await updateIncome(db, id, v), id) : (await addIncome(db, v)).result.id;
    }
    case "account": {
      const v = accountFromForm(fd);
      return id ? (await updateAccount(db, id, v), id) : (await addAccount(db, v)).result.id;
    }
    case "card": {
      const v = cardFromForm(fd);
      // Special rates are edited on the Cards page; the add form can include one.
      if (id) return (await updateCreditCard(db, id, v), id);
      return (await addCreditCard(db, { ...v, promotions: cardPromotionFromForm(fd, v.apr ?? null) })).result.id;
    }
    case "loan": {
      const v = loanFromForm(fd);
      return id ? (await updateLoan(db, id, v), id) : (await addLoan(db, v)).result.id;
    }
    case "retirement": {
      const v = retirementFromForm(fd);
      return id ? (await updateRetirementAccount(db, id, v), id) : (await addRetirementAccount(db, v)).result.accountId;
    }
    case "recurring": {
      const v = recurringFromForm(fd);
      return id ? (await updateRecurring(db, id, v), id) : (await addRecurring(db, v)).result.id;
    }
    case "goal": {
      const v = goalFromForm(fd);
      return id ? (await updateSavingsGoal(db, id, v), id) : (await addSavingsGoal(db, v)).result.id;
    }
    case "housing":
      return (await saveHousing(db, housingFromForm(fd))).result.id;
  }
}

const saveAction = (kind: FieldKind) => async (fd: FormData) => {
  const { db } = await requireProfile();
  return run(LABEL[kind], () => saveFromForm(db, kind, fd));
};

export async function addIncomeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("income")(fd);
}
export async function addAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("account")(fd);
}
export async function addCardAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("card")(fd);
}
export async function addLoanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("loan")(fd);
}
export async function addRetirementAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("retirement")(fd);
}
export async function addRecurringAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("recurring")(fd);
}
export async function addGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  await requireSession();
  return saveAction("goal")(fd);
}

export async function updateCardSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Card settings", () =>
    updateCardSettings(db, {
      cardId: Number(fd.get("cardId")),
      statementDay: int(fd, "statementDay"),
      dueDay: int(fd, "dueDay"),
      ...payFieldsFromForm(fd),
      statementFeesCents: money(fd, "statementFees"),
      autopay: bool(fd, "autopay"),
    }),
  );
}

// ---------------------------------------------------------------- setup wizard

/** A record's current form values, or null when it's gone. */
async function currentValues(db: DB, kind: FieldKind, id: number): Promise<FormValues | null> {
  if (kind === "housing") {
    const h = await loadHousing(db);
    if (!h || h.row.id !== id) return null;
    const o = h.row.homeValueAccountId != null ? await loadOverview(db) : null;
    return housingValues(h.row, o?.accounts.find((a) => a.id === h.row.homeValueAccountId)?.balanceCents);
  }
  const o = await loadOverview(db);
  const values = <T,>(row: T | undefined, toValues: (r: T) => FormValues) => (row ? toValues(row) : null);
  switch (kind) {
    case "account":
      return values(o.bankAccounts.find((r) => r.id === id), accountValues);
    case "income":
      return values(o.income.find((r) => r.id === id), incomeValues);
    case "card":
      return values(o.cards.find((r) => r.id === id), (c) => cardValues(c));
    case "loan":
      return values(o.loans.find((r) => r.id === id), loanValues);
    case "retirement":
      return values(o.retirement.find((r) => r.accountId === id), retirementValues);
    case "recurring":
      return values(o.recurring.find((r) => r.id === id), recurringValues);
    case "goal":
      return values(o.goals.find((r) => r.id === id), goalValues);
  }
}

/** A list sent as repeated fields and/or comma-separated: `__later=a&__later=b` or `__fields=a,b`. */
const list = (fd: FormData, k: string) => fd.getAll(k).flatMap((v) => (typeof v === "string" ? v.split(",") : [])).filter(Boolean);

/**
 * Save one wizard screen. The screen's own fields (`__fields`) are laid over the record's current
 * values, so the rest is saved unchanged; with no `id`, the screen adds the record. Fields marked
 * "add later" (`__later`) or "skip" (`__skip`) keep their value (empty); skipped ones are then
 * recorded. On success, goes to `__next` with `{id}` replaced by the record's id.
 */
export async function saveWizardScreenAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const kind = s(fd, "__kind");
  const next = s(fd, "__next") ?? "";
  if (!isFieldKind(kind) || !next.startsWith("/setup")) return { error: "Something went wrong with this form. Refresh the page and try again." };
  const { db } = await requireProfile();
  const id = editId(fd);
  const fields = list(fd, "__fields");
  // "Add these later" leaves the whole screen as it is.
  const keep = new Set(fd.get("__allLater") ? fields : [...list(fd, "__later"), ...list(fd, "__skip")]);
  // Add later / Skip on "Deposited into" leaves the whole split as it is.
  if (keep.has("depositAccountId")) for (const f of DEPOSIT_FIELD_NAMES) keep.add(f);
  if (id == null && fd.get("__allLater")) return { error: "Fill in this first screen to add it, or go back." };

  let merged: FormData;
  if (id != null) {
    const values = await currentValues(db, kind, id);
    if (!values) return { error: "That item isn't there anymore. Go back to the list and try again." };
    merged = toFormData(values);
    merged.set("id", String(id));
  } else merged = new FormData();
  for (const f of fields) {
    if (keep.has(f)) continue;
    merged.delete(f);
    // An unticked box or an empty field sends nothing, or "": either way the value is cleared.
    for (const v of fd.getAll(f)) if (typeof v === "string" && v !== "") merged.append(f, v);
  }

  let savedId: number;
  try {
    savedId = await saveFromForm(db, kind, merged);
    if (!fd.get("__allLater")) {
      for (const f of list(fd, "__skip")) await setFieldSkipped(db, kind, savedId, f, true);
      // Undo on a field skipped before (filling it in un-skips it on save anyway).
      for (const f of list(fd, "__unskip")) await setFieldSkipped(db, kind, savedId, f, false);
    }
    // A Roth IRA's "put in so far this year" is a contribution, not a setting (the add form records it the same way).
    const contributed = id != null && kind === "retirement" && fields.includes("contributedThisYear") && !keep.has("contributedThisYear") ? money(fd, "contributedThisYear") : null;
    if (contributed) {
      const date = today();
      await addIraContribution(db, { accountId: savedId, date, taxYear: Number(date.slice(0, 4)), amountCents: contributed });
    }
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  // Navigate from here: saving changes the page under the form (e.g. a new record), so the form may be gone
  // before it could move on by itself. `saved=1` shows "✓ … saved" on the next screen.
  redirect(`${next.replaceAll("{id}", String(savedId))}&saved=1`);
}

/** The wizard's special-rate screen: adds the special rate (as on the Cards page), then goes to `__next`. */
export async function saveWizardPromotionAction(prev: ActionState, fd: FormData): Promise<ActionState> {
  const next = s(fd, "__next") ?? "";
  if (!next.startsWith("/setup")) return { error: "Something went wrong with this form. Refresh the page and try again." };
  // Store financing charges the card's own rate back unless another is given (as the Add-card form does).
  if (fd.get("kind") === "deferred_interest" && !s(fd, "retroApr")) {
    const { db } = await requireProfile();
    const [card] = await db.select({ apr: creditCards.apr }).from(creditCards).where(eq(creditCards.id, Number(fd.get("creditCardId"))));
    if (card?.apr != null) fd.set("retroApr", String(Number((card.apr * 100).toFixed(4))));
  }
  const res = await addPromotionAction(prev, fd);
  if (res?.error) return res;
  redirect(`${next}&saved=1`);
}

/** Skip a field ("doesn't apply") or undo that: `kind`, `id`, `field`, `skip` ("1" or "0"). */
export async function setFieldSkippedAction(fd: FormData) {
  const kind = s(fd, "kind");
  const id = int(fd, "id");
  const field = s(fd, "field");
  if (!isFieldKind(kind) || id == null || !field) return;
  const { db } = await requireProfile();
  await setFieldSkipped(db, kind, id, field, fd.get("skip") !== "0");
  revalidatePath("/", "layout");
}

// ---------------------------------------------------------------- delete, balances

export async function deleteRecordAction(fd: FormData) {
  const { db } = await requireProfile();
  const label = String(fd.get("label"));
  const res = await deleted(`Deleted ${label}.`, () => deleteRecord(db, String(fd.get("kind")) as DeletableKind, Number(fd.get("id")), label));
  revalidatePath("/", "layout");
  return res;
}

/** Balance form: fields named `bal_<accountId>`; only changed values (vs `orig_<id>`) are saved. */
export async function updateBalancesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const asOf = s(fd, "asOf") ?? undefined;
  const updates: { accountId: number; balanceCents: number; asOf?: string }[] = [];
  try {
    for (const [key] of fd.entries()) {
      if (!key.startsWith("bal_")) continue;
      const id = Number(key.slice(4));
      const next = money(fd, key);
      const orig = money(fd, `orig_${id}`);
      if (next !== null && next !== orig) updates.push({ accountId: id, balanceCents: next, asOf });
    }
  } catch (err) {
    return failure(err);
  }
  const statements: { accountId: number; statementBalanceCents: number | null; asOf?: string }[] = [];
  try {
    for (const [key] of fd.entries()) {
      if (!key.startsWith("stmt_")) continue;
      const id = Number(key.slice(5));
      const next = money(fd, key);
      const orig = money(fd, `origstmt_${id}`);
      // Same amount as last month still means a new statement if a new cycle has closed since.
      const newCycle = next !== null && fd.get(`stmtcycle_${id}`) === "new";
      if (next !== orig || newCycle) statements.push({ accountId: id, statementBalanceCents: next, asOf });
    }
  } catch (err) {
    return failure(err);
  }
  if (updates.length === 0 && statements.length === 0) return { ok: "Nothing changed." };
  const what = statements.length === 0 ? "balance" : "change";
  const n = statements.length === 0 ? updates.length : updates.length + statements.length;
  return run(`${n} ${what}${n === 1 ? "" : "s"}`, () => updateBalances(db, updates, statements));
}
