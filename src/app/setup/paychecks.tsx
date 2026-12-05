import { requireProfile } from "@/server/profile-context";
import { upcomingPaychecks } from "@/services/plan";
import type { Overview } from "@/services/overview";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { ActionForm } from "@/components/action-form";
import { Button, Card, Disclosure } from "@/components/ui";
import { MoneyField, SelectField, TextField } from "@/components/field";
import { DeleteForm } from "@/components/undo-toast";
import { removeIncomeChangeAction, removePaycheckAdjustmentAction, setIncomeChangeAction, setPaycheckAdjustmentAction } from "@/app/actions/plan";
import { DateField } from "@/components/date-field";
import { incomeChanges } from "@/db/schema";

/**
 * The next few paychecks per income as the plan sees them (first paycheck after a recent start, holiday
 * moves, one-time amounts), with a form to set a different amount for one payday.
 */
export async function UpcomingPaychecks({ income }: { income: Overview["income"] }) {
  const { db } = await requireProfile();
  const sources = income.filter((i) => (i.netPerPaycheckCents ?? 0) > 0);
  const [lists, changes] = await Promise.all([
    Promise.all(sources.map(async (i) => ({ i, checks: await upcomingPaychecks(db, i.id, undefined, 6) }))),
    db.select().from(incomeChanges).orderBy(incomeChanges.effectiveOn),
  ]);
  const y = new Date().getFullYear();
  return (
    <Card title="Upcoming paychecks">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        What your plan expects. If one will be different (unpaid time off, overtime, a bonus, your last paycheck), set its amount below. Got a raise? Add it as a pay change.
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
                      <DeleteForm
                        action={removePaycheckAdjustmentAction}
                        fields={{ id: c.adjustmentId }}
                        confirm={`Go back to the usual amount for ${formatDate(c.date)}?`}
                        aria-label={`Use the usual amount on ${formatDate(c.date)}`}
                      >
                        Use usual amount
                      </DeleteForm>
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
            <PayChanges incomeId={i.id} changes={changes.filter((c) => c.incomeSourceId === i.id)} year={y} />
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Raises and other lasting pay changes for one income, with a form to add one. */
function PayChanges({ incomeId, changes, year }: { incomeId: number; changes: (typeof incomeChanges.$inferSelect)[]; year: number }) {
  return (
    <Disclosure summary={changes.length ? `Pay changes (${changes.length})` : "Raise or lasting pay change?"} className="mt-2" open={changes.length > 0}>
      {changes.length > 0 && (
        <ul className="mb-3 divide-y divide-slate-100 dark:divide-slate-800">
          {changes.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
              <span className="min-w-0">
                <span className="font-medium">From {formatDate(c.effectiveOn)}</span>
                <span className="ml-2 text-sm text-slate-600 dark:text-slate-400">
                  {[c.grossAnnualCents != null ? `${formatMoney(c.grossAnnualCents)} a year before taxes` : null, c.note].filter(Boolean).join(" · ")}
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span className="tabular-nums font-medium">{formatMoney(c.netPerPaycheckCents)} per paycheck</span>
                <DeleteForm action={removeIncomeChangeAction} fields={{ id: c.id }} aria-label={`Remove the pay change from ${formatDate(c.effectiveOn)}`}>
                  Remove
                </DeleteForm>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ActionForm action={setIncomeChangeAction} resetOnSuccess className="grid gap-3">
        <input type="hidden" name="incomeSourceId" value={incomeId} />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <DateField label="First paycheck with the new amount" name="effectiveOn" fromYear={year - 1} toYear={year + 2} required />
          <MoneyField label="New take-home per paycheck" name="net" required hint="From your new pay stub, or your best guess" />
          <MoneyField label="New yearly pay before taxes" name="gross" hint="Optional; updates your 401(k) figures" />
          <TextField label="Note about the change (optional)" name="note" placeholder="e.g. 3% raise" maxLength={120} />
        </div>
        <div>
          <Button type="submit" variant="secondary">
            Save pay change
          </Button>
        </div>
      </ActionForm>
    </Disclosure>
  );
}
