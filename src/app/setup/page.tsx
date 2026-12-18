import { Suspense } from "react";
import { Button, ButtonLink, PageHeader } from "@/components/ui";
import { PageSkeleton } from "@/components/page-skeleton";
import { requireProfile } from "@/server/profile-context";
import { loadOverview } from "@/services/overview";
import { loadSkippedCommonBills } from "@/services/plan";
import { nextAfter, prevBefore } from "./wizard/flow";
import { QuickBills } from "./quick-bills";
import { loadPlan } from "@/services/plan";
import { loadSetupProgress, SETUP_STEPS, type DataStepId, type SetupStepId } from "@/services/setup-progress";
import { skipStepAction } from "./actions";
import { HousingStep } from "./housing-step";
import { ReviewStep } from "./review-step";
import { stepHref } from "./shared";
import { Stepper, STEP_INFO } from "./stepper";
import { Welcome } from "./welcome";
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

export default function SetupPage({ searchParams }: PageProps<"/setup">) {
  return (
    <>
      <PageHeader title="Setup" subtitle="Add your money details once. Anything can wait for later, and every save can be undone." />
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
  const { db, profile } = await requireProfile();
  const o = await loadOverview(db);
  const progress = await loadSetupProgress(db, o);

  const step: SetupStepId = SETUP_STEPS.find((s) => s.id === rawStep)?.id ?? progress.nextStep ?? "accounts";
  const current = SETUP_STEPS.find((s) => s.id === step)!;
  // Back and Continue follow the steps setup goes through (quick setup's, or all of them).
  const prevId = prevBefore(step, progress);
  const prev = prevId ? { id: prevId } : undefined;
  const next = nextAfter(step, progress);
  const inFlow = (progress.flow as string[]).includes(step);
  const isReview = step === "review";
  const isSkipped = progress.skipped.includes(step as DataStepId);
  const hasItems = !isReview && progress.counts[step as DataStepId] > 0;

  // The plan's 0% advice, so the cards here say what the Dashboard says.
  const offers = step === "cards" ? (await loadPlan(db, "paycheck", { birthYear: profile.birthYear })).zeroOffers : [];

  // First visit: what setup covers, then Start.
  if (progress.doneCount === 0 && rawStep == null) return <Welcome />;

  // The wizard adds records a few questions at a time; Edit (`&edit=`) keeps the full forms.
  const kind = KIND_OF[step];
  const wizardOn = kind != null && edit == null && !isSkipped;
  const params: WizardParams = { item: posInt(sp.item), screen: posInt(sp.screen), done: sp.done === "1", saved: sp.saved === "1" };
  const wizard = wizardOn ? <WizardStep kind={kind} o={o} progress={progress} params={params} /> : undefined;

  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start">
      <Stepper step={step} progress={progress} />
      <div className="grid min-w-0 gap-6">
        <div>
          <p className="text-sm font-medium text-slate-600 dark:text-slate-400">
            {isReview ? "Last check" : inFlow ? `Step ${progress.flow.indexOf(step as DataStepId) + 1} of ${progress.totalCount}` : "Any time"}
          </p>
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

        {step === "accounts" && <AccountsStep o={o} progress={progress} edit={edit} add={wizard} />}
        {step === "income" && <IncomeStep o={o} progress={progress} edit={edit} add={wizard} />}
        {step === "housing" && (wizard ?? <HousingStep o={o} />)}
        {step === "cards" && <CardsStep o={o} progress={progress} edit={edit} field={field} add={wizard} offers={offers} />}
        {step === "loans" && <LoansStep o={o} progress={progress} edit={edit} add={wizard} />}
        {step === "retirement" && <RetirementStep o={o} progress={progress} edit={edit} add={wizard} />}
        {step === "recurring" &&
          (progress.quick && edit == null && !isSkipped ? (
            <QuickBills o={o} skipped={await loadSkippedCommonBills(db)} />
          ) : (
            <RecurringStep o={o} progress={progress} edit={edit} add={wizard} skippedBills={await loadSkippedCommonBills(db)} />
          ))}
        {step === "goals" && <GoalsStep o={o} progress={progress} edit={edit} add={wizard} />}
        {isReview && <ReviewStep o={o} progress={progress} />}
        {edit != null && field && <FocusField name={field} within={step === "housing" ? undefined : `item-${edit}`} />}

        {/* In the wizard each screen has its own buttons: only Back and "doesn't apply" stay here. Quick setup's bills have their own too. */}
        {!isReview && wizardOn && !(progress.quick && step === "recurring") && (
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
                <ButtonLink variant="ghost" href={next.href}>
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
              <ButtonLink size="lg" href={next.href} className="w-full sm:w-auto">
                {next.plan ? "See your plan →" : "Continue →"}
              </ButtonLink>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
