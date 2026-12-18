import Link from "next/link";
import { cx } from "@/components/ui";
import { SETUP_STEPS, type DataStepId, type SetupProgress, type SetupStepId } from "@/services/setup-progress";
import { stepHref } from "./shared";

/** Short names for the step list, and one sentence on what each step is for. */
export const STEP_INFO: Record<SetupStepId, { short: string; intro: string }> = {
  accounts: { short: "Accounts", intro: "Add the accounts where you keep money. Your plan needs to know where your paycheck lands and how much cushion you have." },
  income: { short: "Income", intro: "Your take-home pay is where your plan starts, and it lines up with your paydays." },
  housing: { short: "Housing", intro: "Rent or a mortgage is usually your biggest bill. Tell us which one applies." },
  cards: { short: "Cards", intro: "Add each credit card so your plan can tell you what to pay and when." },
  loans: { short: "Loans", intro: "Student, car and other loans. Add each one separately." },
  retirement: { short: "Retirement", intro: "A 401(k) or IRA, if you have one." },
  recurring: { short: "Bills", intro: "Anything that charges you on a schedule: phone, insurance, streaming, utilities." },
  goals: { short: "Goals", intro: "What you're saving for, like a trip or a car. Your plan puts money toward each one after your emergency fund." },
  review: { short: "Review", intro: "Check what's still to add and what you entered, then see your dashboard." },
};

type StepState = { done: boolean; skipped: boolean; later: number };

function stateOf(id: SetupStepId, p: SetupProgress): StepState {
  if (id === "review") return { done: false, skipped: false, later: 0 };
  const skipped = p.skipped.includes(id as DataStepId);
  return { done: !skipped && p.counts[id as DataStepId] > 0, skipped, later: skipped ? 0 : p.laterCount[id as DataStepId] };
}

/** The steps setup goes through, then Review. */
const flowSteps = (p: SetupProgress) => SETUP_STEPS.filter((s) => s.id === "review" || (p.flow as string[]).includes(s.id));
/** Quick setup's steps for later (retirement, goals). */
const laterSteps = (p: SetupProgress) => SETUP_STEPS.filter((s) => s.id !== "review" && !(p.flow as string[]).includes(s.id));

function StepList({ step, progress }: { step: SetupStepId; progress: SetupProgress }) {
  const later = laterSteps(progress);
  return (
    <>
      <StepLinks steps={flowSteps(progress)} step={step} progress={progress} />
      {later.length > 0 && (
        <div>
          <p className="px-2.5 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Any time</p>
          <StepLinks steps={later} step={step} progress={progress} />
        </div>
      )}
    </>
  );
}

function StepLinks({ steps, step, progress }: { steps: (typeof SETUP_STEPS)[number][]; step: SetupStepId; progress: SetupProgress }) {
  return (
    <ol className="grid gap-0.5">
      {steps.map((s) => {
        const st = stateOf(s.id, progress);
        const here = s.id === step;
        return (
          <li key={s.id}>
            <Link
              href={stepHref(s.id)}
              aria-current={here ? "step" : undefined}
              className={cx(
                "flex items-center gap-2 rounded-lg px-2.5 py-2 text-sm pointer-coarse:min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600",
                here ? "bg-slate-900 font-medium text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              <span
                aria-hidden
                className={cx(
                  "grid h-5 w-5 shrink-0 place-items-center rounded-full border text-xs",
                  st.done ? "border-blue-600 bg-blue-600 text-white dark:border-green-500 dark:bg-green-500" : here ? "border-current" : "border-slate-400 dark:border-slate-600",
                )}
              >
                {st.done ? "✓" : st.skipped ? "–" : ""}
              </span>
              <span className="min-w-0 flex-1">{STEP_INFO[s.id].short}</span>
              {st.done && <span className="sr-only">(done)</span>}
              {st.skipped && <span className={cx("text-xs", here ? "opacity-80" : "text-slate-500 dark:text-slate-400")}>skipped</span>}
              {st.later > 0 && (
                <span className={cx("text-xs", here ? "opacity-90" : "text-amber-800 dark:text-amber-300")}>
                  {st.later} later<span className="sr-only"> to add</span>
                </span>
              )}
            </Link>
          </li>
        );
      })}
    </ol>
  );
}

function Bar({ progress }: { progress: SetupProgress }) {
  return (
    <div>
      <p className="mb-1.5 text-sm text-slate-600 dark:text-slate-400">
        {progress.doneCount} of {progress.totalCount} steps done
      </p>
      <div
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={progress.totalCount}
        aria-valuenow={progress.doneCount}
        aria-valuetext={`${progress.doneCount} of ${progress.totalCount} steps done`}
        className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
      >
        <div className="h-full rounded-full bg-blue-600 transition-all dark:bg-green-500" style={{ width: `${(progress.doneCount / progress.totalCount) * 100}%` }} />
      </div>
    </div>
  );
}

/**
 * The setup steps: a list down the left on wide screens; on a phone, "4 of 8 · Cards ▾" that opens it.
 * Review comes after them and isn't counted as a step. Quick setup lists its own steps, then the ones
 * for later under "Any time".
 * Each step shows ✓ done, skipped, or how many fields wait to be added. The bar counts finished steps.
 */
export function Stepper({ step, progress }: { step: SetupStepId; progress: SetupProgress }) {
  const idx = (progress.flow as string[]).indexOf(step);
  return (
    <nav aria-label="Setup steps" className="lg:sticky lg:top-4">
      <details className="group rounded-xl border border-slate-200 bg-white lg:hidden dark:border-slate-800 dark:bg-slate-900">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 text-base font-medium [&::-webkit-details-marker]:hidden">
          <span>
            {step === "review" || idx < 0 ? STEP_INFO[step].short : `${idx + 1} of ${progress.totalCount} · ${STEP_INFO[step].short}`}
          </span>
          <span aria-hidden className="text-sm text-slate-500 transition-transform group-open:rotate-180 dark:text-slate-400">
            ▼
          </span>
        </summary>
        <div className="grid gap-3 border-t border-slate-200 p-3 dark:border-slate-800">
          <Bar progress={progress} />
          <StepList step={step} progress={progress} />
        </div>
      </details>
      <div className="hidden gap-4 lg:grid">
        <Bar progress={progress} />
        <StepList step={step} progress={progress} />
      </div>
    </nav>
  );
}
