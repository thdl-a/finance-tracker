"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { toCents } from "@/core/money";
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
  updateBalances,
  updateCardSettings,
  type DeletableKind,
} from "@/services/setup";

export type ActionState = { error?: string; ok?: string } | undefined;

// ---- FormData parsing: dollars → cents, percent → decimal, blanks → null
const s = (fd: FormData, k: string) => {
  const v = String(fd.get(k) ?? "").trim();
  return v === "" ? null : v;
};
const money = (fd: FormData, k: string) => (s(fd, k) === null ? null : toCents(s(fd, k)!));
const pct = (fd: FormData, k: string) => (s(fd, k) === null ? null : Number(s(fd, k)) / 100);
const int = (fd: FormData, k: string) => (s(fd, k) === null ? null : Number(s(fd, k)));
const bool = (fd: FormData, k: string) => fd.get(k) === "on";

function message(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
  }
  if (err instanceof Error) return err.message;
  return "Something went wrong.";
}

async function run(label: string, fn: () => Promise<unknown>): Promise<ActionState> {
  try {
    await fn();
  } catch (err) {
    return { error: message(err) };
  }
  revalidatePath("/", "layout");
  return { ok: `${label} saved. You can undo it from the sidebar or History.` };
}

export async function addIncomeAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Income", () =>
    addIncome(db, {
      name: s(fd, "name") ?? "",
      kind: (s(fd, "kind") ?? "salary") as "salary",
      grossAnnualCents: money(fd, "gross"),
      payFrequency: (s(fd, "frequency") ?? "biweekly") as "biweekly",
      nextPayday: s(fd, "nextPayday"),
      payLagDays: int(fd, "payLagDays"),
      netPerPaycheckCents: money(fd, "net") ?? -1,
      pretax401kCents: money(fd, "pretax401k"),
      roth401kCents: money(fd, "roth401k"),
      healthCents: money(fd, "health"),
      hsaFsaCents: money(fd, "hsaFsa"),
      taxesCents: money(fd, "taxes"),
      otherDeductionsCents: money(fd, "otherDeductions"),
      depositAccountId: int(fd, "depositAccountId"),
    }),
  );
}

export async function addAccountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Account", () =>
    addAccount(db, {
      name: s(fd, "name") ?? "",
      type: (s(fd, "type") ?? "checking") as "checking",
      institution: s(fd, "institution"),
      balanceCents: money(fd, "balance") ?? 0,
      annualRate: pct(fd, "apy"),
    }),
  );
}

export async function addCardAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  const promoKind = s(fd, "promoKind");
  return run("Card", async () => {
    const deferred = promoKind === "deferred_interest";
    if (promoKind && !s(fd, "promoEndsOn")) throw new Error("Pick the month, day and year the promotion ends.");
    await addCreditCard(db, {
      cardProductId: int(fd, "cardProductId"),
      nickname: s(fd, "nickname"),
      last4: s(fd, "last4") ?? "",
      balanceCents: money(fd, "balance") ?? 0,
      statementBalanceCents: money(fd, "statementBalance"),
      statementFeesCents: money(fd, "statementFees"),
      payStrategy: (s(fd, "payStrategy") ?? null) as "minimum" | null,
      creditLimitCents: money(fd, "limit") ?? -1,
      apr: pct(fd, "apr") ?? -1,
      statementDay: int(fd, "statementDay"),
      dueDay: int(fd, "dueDay"),
      autopay: bool(fd, "autopay"),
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
      payStrategy: (s(fd, "payStrategy") ?? null) as "minimum" | null,
      statementFeesCents: money(fd, "statementFees"),
      autopay: bool(fd, "autopay"),
    }),
  );
}

export async function addLoanAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Loan", () =>
    addLoan(db, {
      name: s(fd, "name") ?? "",
      institution: s(fd, "institution"),
      loanType: (s(fd, "loanType") ?? "other") as "other",
      balanceCents: money(fd, "balance") ?? -1,
      rate: pct(fd, "rate") ?? -1,
      monthlyPaymentCents: money(fd, "payment") ?? -1,
      extraPaymentCents: money(fd, "extra") ?? 0,
      dueDay: int(fd, "dueDay"),
      termMonths: int(fd, "termMonths"),
      rateType: s(fd, "rateType") as "fixed" | undefined,
      studentLoanKind: s(fd, "studentLoanKind") as "federal" | undefined,
      repaymentPlan: s(fd, "repaymentPlan") as "standard" | undefined,
      pursuingPslf: fd.get("pursuingPslf") === "on",
      federalLoanType: s(fd, "federalLoanType") as "plus" | undefined,
    }),
  );
}

export async function addRetirementAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Retirement account", () =>
    addRetirementAccount(db, {
      kind: (s(fd, "kind") ?? "401k") as "401k",
      name: s(fd, "name") ?? "",
      institution: s(fd, "institution"),
      balanceCents: money(fd, "balance") ?? -1,
      traditionalPct: pct(fd, "traditionalPct"),
      rothPct: pct(fd, "rothPct"),
      matchRate: pct(fd, "matchRate"),
      matchUpToPct: pct(fd, "matchUpToPct"),
      annualContributionCents: money(fd, "annualContribution"),
      contributedThisYearCents: money(fd, "contributedThisYear"),
      goalCents: money(fd, "goal"),
      goalDate: s(fd, "goalDate"),
      expectedReturn: pct(fd, "expectedReturn") ?? 0.07,
    }),
  );
}

export async function addRecurringAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Recurring cost", () =>
    addRecurring(db, {
      name: s(fd, "name") ?? "",
      kind: (s(fd, "kind") ?? "subscription") as "subscription",
      amountCents: money(fd, "amount") ?? -1,
      currency: (s(fd, "currency") ?? "USD") as "USD",
      frequency: (s(fd, "frequency") ?? "monthly") as "monthly",
      nextChargeOn: s(fd, "nextChargeOn"),
      paidWithAccountId: int(fd, "paidWithAccountId"),
      category: s(fd, "category") ?? "other",
    }),
  );
}

export async function addGoalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { db } = await requireProfile();
  return run("Goal", () =>
    addSavingsGoal(db, {
      name: s(fd, "name") ?? "",
      targetCents: money(fd, "target") ?? -1,
      targetDate: s(fd, "targetDate"),
      linkedAccountId: int(fd, "linkedAccountId"),
      monthlyContributionCents: money(fd, "monthly"),
    }),
  );
}

export async function deleteRecordAction(fd: FormData) {
  const { db } = await requireProfile();
  await deleteRecord(db, String(fd.get("kind")) as DeletableKind, Number(fd.get("id")), String(fd.get("label")));
  revalidatePath("/", "layout");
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
    return { error: message(err) };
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
    return { error: message(err) };
  }
  if (updates.length === 0 && statements.length === 0) return { ok: "Nothing changed." };
  const what = statements.length === 0 ? "balance" : "change";
  const n = statements.length === 0 ? updates.length : updates.length + statements.length;
  return run(`${n} ${what}${n === 1 ? "" : "s"}`, () => updateBalances(db, updates, statements));
}
