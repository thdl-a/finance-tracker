import Link from "next/link";
import { Suspense } from "react";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { housing } from "@/db/schema";
import { ButtonLink, cx, Disclosure, PageHeader } from "@/components/ui";
import { HousingStep } from "./housing-step";
import { AccountsStep, CardsStep, IncomeStep, LoansStep, RecurringStep, RetirementStep } from "./steps";
import { PageSkeleton } from "@/components/page-skeleton";

const STEPS = [
  { id: "income", label: "1. Income" },
  { id: "accounts", label: "2. Bank accounts & goals" },
  { id: "housing", label: "3. Housing" },
  { id: "cards", label: "4. Credit cards" },
  { id: "loans", label: "5. Loans" },
  { id: "retirement", label: "6. Retirement" },
  { id: "recurring", label: "7. Bills & subscriptions" },
] as const;
type StepId = (typeof STEPS)[number]["id"];

export default function SetupPage({ searchParams }: PageProps<"/setup">) {
  return (
    <>
      <PageHeader
        title="Setup"
        subtitle="Add your money details once — skip anything that doesn't apply and come back any time. Every save can be undone. Afterwards, just keep balances up to date on Update balances."
      />
      <Disclosure summary="What to have ready" className="mb-4">
        <ul className="list-disc space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
          <li>A recent pay stub</li>
          <li>The latest statement for each credit card</li>
          <li>Your loan company&apos;s website or statement</li>
          <li>Your 401(k) or IRA website</li>
          <li>A list of your regular bills</li>
        </ul>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Missing something? Skip it and come back.</p>
      </Disclosure>
      <Suspense fallback={<PageSkeleton />}>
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

      <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
        {idx > 0 ? (
          <ButtonLink variant="secondary" href={`/setup?step=${STEPS[idx - 1].id}`}>
            ← Back
          </ButtonLink>
        ) : (
          <span />
        )}
        {idx < STEPS.length - 1 ? (
          <ButtonLink size="lg" href={`/setup?step=${STEPS[idx + 1].id}`}>
            Next: {STEPS[idx + 1].label} →
          </ButtonLink>
        ) : (
          <ButtonLink size="lg" href="/">
            Done — go to dashboard →
          </ButtonLink>
        )}
      </div>
    </div>
  );
}
