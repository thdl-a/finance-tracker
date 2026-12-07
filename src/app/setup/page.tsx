import Link from "next/link";
import { Suspense } from "react";
import { Button, ButtonLink, cx, Disclosure, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { loadSkippedCommonBills } from "@/services/plan";
import { loadSetupProgress, SETUP_STEPS, type DataStepId, type SetupStepId } from "@/services/setup-progress";
import { skipStepAction } from "./actions";
import { HousingStep } from "./housing-step";
import { ReviewStep } from "./review-step";
import { stepHref } from "./shared";
import { AccountsStep, CardsStep, GoalsStep, IncomeStep, LoansStep, RecurringStep, RetirementStep } from "./steps";
import { FocusField } from "./focus-field";
import { WizardStep, type WizardParams } from "./wizard/wizard-step";
import type { FieldKind } from "@/core/setup-fields";

/** Each data step's kind of record, for the wizard. */
const KIND_OF: Partial<Record<SetupStepId, FieldKind>> = {
  accounts: "account",
  income: "income",
  housing: "housing",
  cards: "card",
  loans: "loan",
  retirement: "retirement",
  recurring: "recurring",
  goals: "goal",
};

const posInt = (v: string | string[] | undefined) => (typeof v === "string" && /^\d{1,9}$/.test(v) && Number(v) > 0 ? Number(v) : undefined);

/** Short names for the step list, and one sentence on what each step is for. */
const STEP_INFO: Record<SetupStepId, { short: string; intro: string }> = {
  accounts: { short: "Accounts", intro: "Add the accounts where you keep money. Your plan needs to know where your paycheck lands and how much cushion you have." },
  income: { short: "Income", intro: "Your take-home pay is where your plan starts, and it lines up with your paydays." },
  housing: { short: "Housing", intro: "Rent or a mortgage is usually your biggest bill. Tell us which one applies." },
  cards: { short: "Cards", intro: "Add each credit card so your plan can tell you what to pay and when." },
  loans: { short: "Loans", intro: "Student, car and other loans. Add each one separately." },
  retirement: { short: "Retirement", intro: "A 401(k) or IRA, if you have one." },
  recurring: { short: "Bills", intro: "Anything that charges you on a schedule: phone, insurance, streaming, utilities." },
  goals: { short: "Goals", intro: "What you're saving for, like a trip or a car. Your plan puts money toward each one after your emergency fund." },
  review: { short: "Review", intro: "Check what you entered, fix anything that looks off, then see your dashboard." },
};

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
  const sp = await searchParams;
  const rawStep = typeof sp.step === "string" ? sp.step : undefined;
  const edit = typeof sp.edit === "string" ? sp.edit : undefined;
  // A field to put the cursor in when the edit form opens (from a "missing information" label).
  const field = typeof sp.field === "string" && /^[a-zA-Z]+$/.test(sp.field) ? sp.field : undefined;
  const { db } = await requireProfile();
  const o = await loadOverview(db);
  const progress = await loadSetupProgress(db, o);

  const step: SetupStepId = SETUP_STEPS.find((s) => s.id === rawStep)?.id ?? progress.nextStep ?? "accounts";
  const idx = SETUP_STEPS.findIndex((s) => s.id === step);
  const current = SETUP_STEPS[idx];
  const prev = SETUP_STEPS[idx - 1];
  const next = SETUP_STEPS[idx + 1];
  const isReview = step === "review";
  const isSkipped = progress.skipped.includes(step as DataStepId);
  const hasItems = !isReview && progress.counts[step as DataStepId] > 0;

  // The wizard adds records a few questions at a time; Edit (`&edit=`) keeps the full forms.
  const kind = KIND_OF[step];
  const wizardOn = kind != null && edit == null && !isSkipped;
  const params: WizardParams = { item: posInt(sp.item), screen: posInt(sp.screen), done: sp.done === "1", saved: sp.saved === "1" };
  const wizard = wizardOn ? <WizardStep kind={kind} o={o} progress={progress} params={params} /> : undefined;

  return (
    <div className="grid gap-6">
      <div>
        <p className="mb-2 text-base font-medium text-slate-800 dark:text-slate-200">
          Step {idx + 1} of {SETUP_STEPS.length} · {current.title}
        </p>
        <div
          role="progressbar"
          aria-label="Setup progress"
          aria-valuemin={1}
          aria-valuemax={SETUP_STEPS.length}
          aria-valuenow={idx + 1}
          aria-valuetext={`Step ${idx + 1} of ${SETUP_STEPS.length}`}
          className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
        >
          <div className="h-full rounded-full bg-blue-600 transition-all dark:bg-blue-500" style={{ width: `${((idx + 1) / SETUP_STEPS.length) * 100}%` }} />
        </div>
        <nav aria-label="Setup steps" className="mt-3">
          <ol className="flex flex-wrap gap-1.5">
            {SETUP_STEPS.map((s, n) => {
              const skipped = progress.skipped.includes(s.id as DataStepId);
              const done = s.id !== "review" && !skipped && progress.counts[s.id as DataStepId] > 0;
              const here = s.id === step;
              return (
                <li key={s.id}>
                  <Link
                    href={stepHref(s.id)}
                    aria-current={here ? "step" : undefined}
                    className={cx(
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
                      here
                        ? "border-slate-900 bg-slate-900 font-medium text-white dark:border-slate-100 dark:bg-slate-100 dark:text-slate-900"
                        : "border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800",
                    )}
                  >
                    <span className="tabular-nums">{n + 1}.</span> {STEP_INFO[s.id].short}
                    {done && (
                      <>
                        <span aria-hidden>✓</span>
                        <span className="sr-only">(done)</span>
                      </>
                    )}
                    {skipped && <span className="text-xs opacity-80">(skipped)</span>}
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      </div>

      <div>
        <h2 className="text-xl font-semibold tracking-tight">{current.title}</h2>
        <p className="mt-1 max-w-3xl text-base text-slate-600 dark:text-slate-400">{STEP_INFO[step].intro}</p>
      </div>

      {isSkipped && (
        <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-slate-300 bg-slate-50 px-4 py-3 text-base text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
          <span className="min-w-0 flex-1 basis-60">You marked this as doesn&apos;t apply.</span>
          <form action={skipStepAction}>
            <input type="hidden" name="step" value={step} />
            <input type="hidden" name="skip" value="0" />
            <Button variant="secondary" size="sm">
              Undo
            </Button>
          </form>
        </div>
      )}

      {step === "accounts" && <AccountsStep o={o} edit={edit} add={wizard} />}
      {step === "income" && <IncomeStep o={o} edit={edit} add={wizard} />}
      {step === "housing" && (wizard ?? <HousingStep o={o} />)}
      {step === "cards" && <CardsStep o={o} edit={edit} field={field} add={wizard} />}
      {step === "loans" && <LoansStep o={o} edit={edit} add={wizard} />}
      {step === "retirement" && <RetirementStep o={o} edit={edit} add={wizard} />}
      {step === "recurring" && <RecurringStep o={o} edit={edit} add={wizard} skippedBills={await loadSkippedCommonBills(db)} />}
      {step === "goals" && <GoalsStep o={o} edit={edit} add={wizard} />}
      {isReview && <ReviewStep o={o} progress={progress} />}
      {edit != null && field && <FocusField name={field} within={step === "housing" ? undefined : `item-${edit}`} />}

      {/* In the wizard each screen has its own buttons: only Back and "doesn't apply" stay here. */}
      {!isReview && wizardOn && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-4 dark:border-slate-800">
          {prev && (
            <ButtonLink variant="secondary" href={stepHref(prev.id)}>
              ← {STEP_INFO[prev.id].short}
            </ButtonLink>
          )}
          {!hasItems && (
            <>
              <form action={skipStepAction}>
                <input type="hidden" name="step" value={step} />
                <input type="hidden" name="skip" value="1" />
                <Button variant="ghost">Skip, doesn&apos;t apply</Button>
              </form>
              <ButtonLink variant="ghost" href={stepHref(next.id)}>
                Do this step later →
              </ButtonLink>
            </>
          )}
        </div>
      )}

      {!isReview && !wizardOn && (
        <div className="grid gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          {!isSkipped && <p className="text-sm text-slate-600 dark:text-slate-400">Press Save for anything you changed — it isn&apos;t saved until you do.</p>}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {prev && (
                <ButtonLink variant="secondary" href={stepHref(prev.id)}>
                  ← Back
                </ButtonLink>
              )}
              {!isSkipped && !hasItems && (
                <form action={skipStepAction}>
                  <input type="hidden" name="step" value={step} />
                  <input type="hidden" name="skip" value="1" />
                  <Button variant="ghost">Skip, doesn&apos;t apply</Button>
                </form>
              )}
            </div>
            <ButtonLink size="lg" href={stepHref(next.id)} className="w-full sm:w-auto">
              Continue →
            </ButtonLink>
          </div>
        </div>
      )}
    </div>
  );
}
