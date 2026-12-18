import { Button, Card } from "@/components/ui";
import { startSetupAction } from "./actions";

/**
 * First visit (nothing added yet): two ways to set up. Quick asks only what the plan needs and shows
 * the plan right after; full goes through every step. Either way, the rest can be added any time.
 */
export function Welcome() {
  return (
    <Card className="max-w-3xl">
      <h2 className="text-xl font-semibold tracking-tight">Let&apos;s set up your plan</h2>
      <p className="mt-2 text-base text-slate-700 dark:text-slate-300">
        Don&apos;t have something handy? Choose <strong>Add later</strong> and it waits for you. Skip anything that doesn&apos;t apply, and undo any save from
        the sidebar.
      </p>
      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <form action={startSetupAction} className="flex flex-col gap-3 rounded-xl border-2 border-blue-600 p-4 dark:border-blue-400">
          <input type="hidden" name="mode" value="quick" />
          <div>
            <h3 className="text-base font-semibold">Quick setup</h3>
            <p className="text-sm font-medium text-blue-800 dark:text-blue-300">About 10 minutes</p>
          </div>
          <p className="text-base text-slate-700 dark:text-slate-300">
            Just what your plan needs: bank balances, your pay, rent or mortgage, cards, loans and bills, with all your bills on one screen. Your plan shows
            right after.
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">Retirement, savings goals and other details wait under Still to add.</p>
          <Button size="lg" className="mt-auto">
            Start quick setup →
          </Button>
        </form>
        <form action={startSetupAction} className="flex flex-col gap-3 rounded-xl border border-slate-300 p-4 dark:border-slate-700">
          <input type="hidden" name="mode" value="full" />
          <div>
            <h3 className="text-base font-semibold">Full setup</h3>
            <p className="text-sm font-medium text-slate-600 dark:text-slate-400">About 30 minutes</p>
          </div>
          <p className="text-base text-slate-700 dark:text-slate-300">
            Everything in one go, a few questions at a time: also retirement accounts and employer match, savings goals, paycheck deductions and card details.
          </p>
          <Button size="lg" variant="secondary" className="mt-auto">
            Start full setup
          </Button>
        </form>
      </div>
      <div className="mt-6">
        <h3 className="text-base font-semibold">Good to have nearby</h3>
        <ul className="mt-2 grid list-disc gap-1 pl-5 text-base text-slate-700 dark:text-slate-300 sm:grid-cols-2">
          <li>A recent pay stub</li>
          <li>Your card and bank apps, or latest statements</li>
          <li>Your loan statements</li>
          <li>A list of your regular bills</li>
        </ul>
      </div>
    </Card>
  );
}
