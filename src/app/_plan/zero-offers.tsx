import { ActionForm } from "@/components/action-form";
import { MoneyField } from "@/components/field";
import { Button } from "@/components/ui";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { ZeroOffer } from "@/core/plan";
import { setPromoSetAsideAction } from "@/app/actions/plan";

/** 0% offers: minimum now, monthly set-aside, payoff a month before the end. */
export function ZeroOffers({ offers }: { offers: ZeroOffer[] }) {
  return (
    <ul className="grid gap-4">
      {offers.map((z) => (
        <li key={z.debtId} className="grid gap-2 border-b border-slate-100 pb-4 last:border-0 last:pb-0 dark:border-slate-800">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="font-medium">{z.name}</span>
            <span className="tabular-nums font-semibold">{formatMoney(z.balanceCents)} left</span>
          </div>
          <dl className="grid gap-x-6 gap-y-1 text-sm text-slate-700 sm:grid-cols-2 dark:text-slate-300">
            <div>
              <dt className="inline text-slate-600 dark:text-slate-400">0% ends: </dt>
              <dd className="inline">{formatDate(z.endsOn)}</dd>
            </div>
            <div>
              <dt className="inline text-slate-600 dark:text-slate-400">Pay it off by: </dt>
              <dd className="inline font-medium">
                {formatDate(z.payoffBy)}
                {z.urgent && " (now)"}
              </dd>
            </div>
            <div>
              <dt className="inline text-slate-600 dark:text-slate-400">Pay each month: </dt>
              <dd className="inline">the minimum, {formatMoney(z.minimumCents)}</dd>
            </div>
            <div>
              <dt className="inline text-slate-600 dark:text-slate-400">To clear it by then: </dt>
              <dd className="inline">{formatMoney(z.monthlyToClearCents)} a month</dd>
            </div>
            {!z.urgent && (
              <div>
                <dt className="inline text-slate-600 dark:text-slate-400">Set aside each month: </dt>
                <dd className="inline">{formatMoney(z.setAsideMonthlyCents)}</dd>
              </div>
            )}
          </dl>
          {z.promoId != null && (
            <ActionForm action={setPromoSetAsideAction} className="flex flex-wrap items-end gap-3">
              <input type="hidden" name="promoId" value={z.promoId} />
              <MoneyField
                label={`Set aside so far for ${z.name}`}
                name="setAside"
                defaultValue={(z.setAsideCents / 100).toFixed(2)}
                hint="Money in savings you're keeping for this payoff. It doesn't count toward your emergency fund."
              />
              <Button type="submit" variant="secondary">
                Save
              </Button>
            </ActionForm>
          )}
        </li>
      ))}
    </ul>
  );
}
