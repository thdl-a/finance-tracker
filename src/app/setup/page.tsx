import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { housing } from "@/db/schema";
import { cx, PageHeader } from "@/components/ui";
import { HousingStep } from "./housing-step";
import { AccountsStep, CardsStep, IncomeStep, LoansStep, RecurringStep, RetirementStep } from "./steps";

const STEPS = [
  { id: "income", label: "1. Income" },
  { id: "accounts", label: "2. Bank accounts & goals" },
  { id: "housing", label: "3. Housing" },
  { id: "cards", label: "4. Credit cards" },
  { id: "loans", label: "5. Loans" },
  { id: "retirement", label: "6. Retirement" },
  { id: "recurring", label: "7. Subscriptions & bills" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

export default function SetupPage({ searchParams }: PageProps<"/setup">) {
  return (
    <>
      <PageHeader
        title="Setup"
        subtitle="Enter everything once; afterwards just update balances. Every step can be skipped and revisited, and every save can be undone."
      />
      <Suspense fallback={<p className="text-sm text-slate-500">Loading…</p>}>
        <SetupContent searchParams={searchParams} />
      </Suspense>
    </>
  );
}

async function SetupContent({ searchParams }: { searchParams: PageProps<"/setup">["searchParams"] }) {
  const raw = (await searchParams).step;
  const step: StepId = STEPS.some((s) => s.id === raw) ? (raw as StepId) : "income";
  const { db } = await requireProfile();
  const [o, housingRow] = await Promise.all([loadOverview(db), db.select({ id: housing.id }).from(housing).limit(1)]);
  const housingCount = housingRow.length;
  const counts: Record<StepId, number> = {
    income: o.income.length,
    accounts: o.bankAccounts.length + o.goals.length,
    housing: housingCount,
    cards: o.cards.length,
    loans: o.loans.length,
    retirement: o.retirement.length,
    recurring: o.recurring.length,
  };
  const idx = STEPS.findIndex((s) => s.id === step);

  return (
    <div className="grid gap-6">
      <nav className="flex flex-wrap gap-2">
        {STEPS.map((s) => (
          <Link
            key={s.id}
            href={`/setup?step=${s.id}`}
            className={cx(
              "rounded-full border px-3 py-1 text-sm",
              s.id === step
                ? "border-slate-900 bg-slate-900 text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                : "border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800",
            )}
          >
            {s.label}
            {counts[s.id] > 0 && <span className="ml-1.5 text-xs opacity-70">✓ {counts[s.id]}</span>}
          </Link>
        ))}
      </nav>

      {step === "income" && <IncomeStep o={o} />}
      {step === "accounts" && <AccountsStep o={o} />}
      {step === "housing" && <HousingStep o={o} />}
      {step === "cards" && <CardsStep o={o} />}
      {step === "loans" && <LoansStep o={o} />}
      {step === "retirement" && <RetirementStep o={o} />}
      {step === "recurring" && <RecurringStep o={o} />}

      <div className="flex justify-between">
        {idx > 0 ? <Link className="text-sm underline" href={`/setup?step=${STEPS[idx - 1].id}`}>← Back</Link> : <span />}
        {idx < STEPS.length - 1 ? (
          <Link className="text-sm font-medium underline" href={`/setup?step=${STEPS[idx + 1].id}`}>Next: {STEPS[idx + 1].label} →</Link>
        ) : (
          <Link className="text-sm font-medium underline" href="/">Done — go to dashboard →</Link>
        )}
      </div>
    </div>
  );
}
