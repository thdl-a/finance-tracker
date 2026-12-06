"use server";

import { revalidatePath } from "next/cache";
import { bool, deleted, failure, FieldError, int, money, pct, required, s } from "@/server/form-data";
import { requireProfile } from "@/server/profile-context";
import {
  addAccount,
  addCreditCard,
  addIncome,
  addLoan,
  addRecurring,
  addRetirementAccount,
  addSavingsGoal,
  deleteRecord,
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

export type ActionState = { error?: string; ok?: string; fields?: string[] } | undefined;

// FormData parsing and plain-English errors live in @/server/form-data.
async function run(label: string, fn: () => Promise<unknown>): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return failure(err);
  }
  revalidatePath("/", "layout");
  return { ok: `${label} saved. Changed your mind? Use Undo in the sidebar.` };
}

/**
 * Every "add" action below also edits: a form with a hidden `id` field (the record's id; for
 * retirement accounts the account id) updates that record instead of adding a new one.
 */
const editId = (fd: FormData) => int(fd, "id");

export async function addIncomeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Income", () => {
    const v = {
      name: s(fd, "name") ?? "",
      kind: (s(fd, "kind") ?? "salary") as "salary",
      grossAnnualCents: money(fd, "gross"),
      payFrequency: (s(fd, "frequency") ?? "biweekly") as "biweekly",
      nextPayday: s(fd, "nextPayday"),
      payLagDays: int(fd, "payLagDays"),
      netPerPaycheckCents: required(money(fd, "net"), "net"),
      pretax401kCents: money(fd, "pretax401k"),
      roth401kCents: money(fd, "roth401k"),
      healthCents: money(fd, "health"),
      hsaFsaCents: money(fd, "hsaFsa"),
      taxesCents: money(fd, "taxes"),
      otherDeductionsCents: money(fd, "otherDeductions"),
      depositAccountId: int(fd, "depositAccountId"),
      startDate: s(fd, "startDate"),
      paydayShift: (s(fd, "paydayShift") ?? "before") as "before",
      irregular: bool(fd, "irregular"),
    };
    return id ? updateIncome(db, id, v) : addIncome(db, v);
  });
}

export async function addAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Account", () => {
    const v = {
      name: s(fd, "name") ?? "",
      type: (s(fd, "type") ?? "checking") as "checking",
      institution: s(fd, "institution"),
      balanceCents: money(fd, "balance") ?? 0,
      annualRate: pct(fd, "apy"),
      minBalanceCents: money(fd, "minBalance"),
    };
    return id ? updateAccount(db, id, v) : addAccount(db, v);
  });
}

/** Card open date and yearly fee (month charged, and the amount when it differs from the card's terms). */
const cardFeeFields = (fd: FormData) => ({
  openedOn: s(fd, "openedOn"),
  annualFeeMonth: int(fd, "annualFeeMonth"),
  annualFeeCents: money(fd, "annualFee"),
});

/** How the card is paid: the strategy and any extra on top (every month unless "Every month" is unticked). */
function payFields(fd: FormData): { payStrategy: "auto" | "statement_full" | "minimum"; extraPaymentCents: number | null; extraRecurring: boolean } {
  const strategy = s(fd, "payStrategy");
  return {
    payStrategy: strategy === "statement_full" || strategy === "minimum" ? strategy : "auto",
    extraPaymentCents: money(fd, "extraPayment"),
    extraRecurring: bool(fd, "extraRecurring"),
  };
}

export async function addCardAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const promoKind = s(fd, "promoKind");
  const id = editId(fd);
  return run("Card", async () => {
    if (id) {
      // Special rates are edited on the Cards page; the card form edits everything else.
      return updateCreditCard(db, id, {
        cardProductId: int(fd, "cardProductId"),
        nickname: s(fd, "nickname"),
        last4: s(fd, "last4") ?? "",
        balanceCents: money(fd, "balance") ?? 0,
        statementBalanceCents: money(fd, "statementBalance"),
        statementFeesCents: money(fd, "statementFees"),
        ...payFields(fd),
        creditLimitCents: required(money(fd, "limit"), "limit"),
        apr: required(pct(fd, "apr"), "apr"),
        statementDay: int(fd, "statementDay"),
        dueDay: int(fd, "dueDay"),
        autopay: bool(fd, "autopay"),
        ...cardFeeFields(fd),
      });
    }
    const deferred = promoKind === "deferred_interest";
    if (promoKind && !s(fd, "promoEndsOn")) throw new FieldError("Pick the month, day and year the promotion ends.", "promoEndsOn");
    await addCreditCard(db, {
      cardProductId: int(fd, "cardProductId"),
      nickname: s(fd, "nickname"),
      last4: s(fd, "last4") ?? "",
      balanceCents: money(fd, "balance") ?? 0,
      statementBalanceCents: money(fd, "statementBalance"),
      statementFeesCents: money(fd, "statementFees"),
      ...payFields(fd),
      creditLimitCents: required(money(fd, "limit"), "limit"),
      apr: required(pct(fd, "apr"), "apr"),
      statementDay: int(fd, "statementDay"),
      dueDay: int(fd, "dueDay"),
      autopay: bool(fd, "autopay"),
      ...cardFeeFields(fd),
      promotions: promoKind
        ? [
            {
              kind: promoKind as "intro_apr",
              endsOn: s(fd, "promoEndsOn") ?? "",
              promoApr: pct(fd, "promoApr") ?? 0,
              balanceCents: money(fd, "promoBalance"),
              feeCents: promoKind === "balance_transfer" ? money(fd, "promoFee") : null,
              originalAmountCents: deferred ? (money(fd, "promoOriginal") ?? money(fd, "promoBalance")) : null,
              purchasedOn: deferred ? s(fd, "promoPurchasedOn") : null,
              // Store cards charge back at the purchase APR unless the terms say otherwise.
              retroApr: deferred ? (pct(fd, "promoRetroApr") ?? pct(fd, "apr")) : null,
            },
          ]
        : [],
    });
  });
}

export async function updateCardSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Card settings", () =>
    updateCardSettings(db, {
      cardId: Number(fd.get("cardId")),
      statementDay: int(fd, "statementDay"),
      dueDay: int(fd, "dueDay"),
      ...payFields(fd),
      statementFeesCents: money(fd, "statementFees"),
      autopay: bool(fd, "autopay"),
    }),
  );
}

export async function addLoanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Loan", () => {
    const v = {
      name: s(fd, "name") ?? "",
      institution: s(fd, "institution"),
      loanType: (s(fd, "loanType") ?? "other") as "other",
      balanceCents: required(money(fd, "balance"), "balance"),
      rate: required(pct(fd, "rate"), "rate"),
      monthlyPaymentCents: required(money(fd, "payment"), "payment"),
      extraPaymentCents: money(fd, "extra") ?? 0,
      dueDay: int(fd, "dueDay"),
      termMonths: int(fd, "termMonths"),
      rateType: s(fd, "rateType") as "fixed" | undefined,
      studentLoanKind: s(fd, "studentLoanKind") as "federal" | undefined,
      repaymentPlan: s(fd, "repaymentPlan") as "standard" | undefined,
      pursuingPslf: fd.get("pursuingPslf") === "on",
      federalLoanType: s(fd, "federalLoanType") as "plus" | undefined,
    };
    return id ? updateLoan(db, id, v) : addLoan(db, v);
  });
}

export async function addRetirementAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Retirement account", () => {
    const v = {
      kind: (s(fd, "kind") ?? "401k") as "401k",
      name: s(fd, "name") ?? "",
      institution: s(fd, "institution"),
      balanceCents: required(money(fd, "balance"), "balance"),
      traditionalPct: pct(fd, "traditionalPct"),
      rothPct: pct(fd, "rothPct"),
      matchRate: pct(fd, "matchRate"),
      matchUpToPct: pct(fd, "matchUpToPct"),
      annualContributionCents: money(fd, "annualContribution"),
      contributedThisYearCents: money(fd, "contributedThisYear"),
      goalCents: money(fd, "goal"),
      goalDate: s(fd, "goalDate"),
      expectedReturn: pct(fd, "expectedReturn") ?? 0.07,
      vestingSchedule: (s(fd, "vestingSchedule") ?? null) as "cliff" | null,
      vestingYears: int(fd, "vestingYears"),
      vestingStartDate: s(fd, "vestingStartDate"),
      employerBalanceCents: money(fd, "employerBalance"),
      vestedPct: pct(fd, "vestedPct"),
    };
    return id ? updateRetirementAccount(db, id, v) : addRetirementAccount(db, v);
  });
}

export async function addRecurringAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Bill or subscription", () => {
    const v = {
      name: s(fd, "name") ?? "",
      kind: (s(fd, "kind") ?? "subscription") as "subscription",
      amountCents: required(money(fd, "amount"), "amount"),
      currency: (s(fd, "currency") ?? "USD") as "USD",
      frequency: (s(fd, "frequency") ?? "monthly") as "monthly",
      nextChargeOn: s(fd, "nextChargeOn"),
      paidWithAccountId: int(fd, "paidWithAccountId"),
      category: s(fd, "category") ?? "other",
    };
    return id ? updateRecurring(db, id, v) : addRecurring(db, v);
  });
}

export async function addGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const id = editId(fd);
  return run("Goal", () => {
    const v = {
      name: s(fd, "name") ?? "",
      targetCents: required(money(fd, "target"), "target"),
      targetDate: s(fd, "targetDate"),
      linkedAccountId: int(fd, "linkedAccountId"),
      monthlyContributionCents: money(fd, "monthly"),
    };
    return id ? updateSavingsGoal(db, id, v) : addSavingsGoal(db, v);
  });
}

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
