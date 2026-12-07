import { ButtonLink, Card } from "@/components/ui";
import { SETUP_STEPS } from "@/services/setup-progress";
import { stepHref } from "./shared";
import { STEP_INFO } from "./stepper";

/** First visit (nothing added yet): what setup covers and what to have ready, then Start. */
export function Welcome() {
  return (
    <Card className="max-w-3xl">
      <h2 className="text-xl font-semibold tracking-tight">Let&apos;s set up your plan</h2>
      <p className="mt-2 text-base text-slate-700 dark:text-slate-300">
        A few questions at a time about your money: easy ones first. Don&apos;t have something handy? Choose <strong>Add later</strong> and it waits for you on the Review step. Skip
        anything that doesn&apos;t apply, and undo any save from the sidebar.
      </p>
      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="text-base font-semibold">What we&apos;ll cover</h3>
          <ol className="mt-2 grid list-decimal gap-1 pl-5 text-base text-slate-700 dark:text-slate-300">
            {SETUP_STEPS.filter((s) => s.id !== "review").map((s) => (
              <li key={s.id}>{STEP_INFO[s.id].short}</li>
            ))}
          </ol>
        </div>
        <div>
          <h3 className="text-base font-semibold">Good to have nearby</h3>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-base text-slate-700 dark:text-slate-300">
            <li>A recent pay stub</li>
            <li>Your card and bank apps, or latest statements</li>
            <li>Your loan and 401(k) or IRA websites</li>
            <li>A list of your regular bills</li>
          </ul>
        </div>
      </div>
      <div className="mt-6">
        <ButtonLink size="lg" href={stepHref(SETUP_STEPS[0].id)}>
          Start setup →
        </ButtonLink>
      </div>
    </Card>
  );
}
