import { requireProfile } from "@/server/profile-context";
import { upcomingPaychecks } from "@/services/plan";
import type { Overview } from "@/services/overview";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { ActionForm } from "@/components/action-form";
import { Button, Card, Disclosure } from "@/components/ui";
import { MoneyField, SelectField, TextField } from "@/components/field";
import { ConfirmButton } from "@/components/confirm-button";
import { removePaycheckAdjustmentAction, setPaycheckAdjustmentAction } from "@/app/actions/plan";

/**
 * The next few paychecks per income as the plan sees them (first paycheck after a recent start, holiday
 * moves, one-time amounts), with a form to set a different amount for one payday.
 */
export async function UpcomingPaychecks({ income }: { income: Overview["income"] }) {
  const { db } = await requireProfile();
  const sources = income.filter((i) => (i.netPerPaycheckCents ?? 0) > 0);
  const lists = await Promise.all(sources.map(async (i) => ({ i, checks: await upcomingPaychecks(db, i.id, undefined, 6) })));
  return (
    <Card title="Upcoming paychecks">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        What your plan expects. If one will be different (unpaid time off, overtime, a bonus, your last paycheck), set its amount below.
      </p>
      <div className="grid gap-6">
        {lists.map(({ i, checks }) => (
          <div key={i.id}>
            {sources.length > 1 && <h3 className="mb-1 text-base font-semibold">{i.name}</h3>}
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {checks.map((c) => (
                <li key={c.scheduled} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
                  <span className="min-w-0">
                    <span className="font-medium">{formatDate(c.date)}</span>
                    {c.note && <span className="ml-2 text-sm text-slate-600 dark:text-slate-400">{c.note}</span>}
                  </span>
                  <span className="flex items-center gap-3">
                    <span className="tabular-nums font-medium">{formatMoney(c.amountCents)}</span>
                    {c.adjustmentId != null && (
                      <form action={removePaycheckAdjustmentAction}>
                        <input type="hidden" name="id" value={c.adjustmentId} />
                        <ConfirmButton variant="danger-ghost" size="sm" confirm={`Go back to the usual amount for ${formatDate(c.date)}?`} aria-label={`Use the usual amount on ${formatDate(c.date)}`}>
                          Use usual amount
                        </ConfirmButton>
                      </form>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            <Disclosure summary="Different amount on one payday?" className="mt-2">
              <ActionForm action={setPaycheckAdjustmentAction} resetOnSuccess className="grid gap-3">
                <input type="hidden" name="incomeSourceId" value={i.id} />
                <div className="grid gap-3 sm:grid-cols-3">
                  <SelectField label="Payday" name="payDate" options={checks.map((c) => [c.scheduled, formatDate(c.date)] as const)} />
                  <MoneyField label="Take-home that day" name="amount" required hint="From your pay stub, or your best guess" />
                  <TextField label="Note (optional)" name="note" placeholder="e.g. unpaid week off" maxLength={120} />
                </div>
                <div>
                  <Button type="submit">Save paycheck amount</Button>
                </div>
              </ActionForm>
            </Disclosure>
          </div>
        ))}
      </div>
    </Card>
  );
}
