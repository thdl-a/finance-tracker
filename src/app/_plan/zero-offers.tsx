import { ActionForm } from "@/components/action-form";
import { MoneyField } from "@/components/field";
import { Button, Disclosure } from "@/components/ui";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import type { ZeroOffer } from "@/core/plan";
import { setPromoSetAsideAction } from "@/app/actions/plan";

/** 0% offers: minimum now, monthly set-aside, payoff a month before the end. */
export function ZeroOffers({ offers }: { offers: ZeroOffer[] }) {
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {offers.map((z) => (
        <li key={z.debtId} className="py-3 first:pt-0 last:pb-0">
          <div className="flex items-baseline justify-between gap-x-4">
            <span className="min-w-0 font-medium">{z.name}</span>
            <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{formatMoney(z.balanceCents)} left</span>
          </div>
          <p className="mt-0.5 text-sm text-slate-700 dark:text-slate-300">
            pay off by <span className="font-medium">{formatDate(z.payoffBy)}</span>
            {z.urgent && " (now)"}
            {z.promoId != null && <> · set aside so far {formatMoney(z.setAsideCents)}</>}
            {!z.urgent && z.setAsideMonthlyCents > 0 && <> · set aside {formatMoney(z.setAsideMonthlyCents)} a month</>}
          </p>
          {z.shortCents > 0 && (
            <p className="mt-1 text-sm text-rose-700 dark:text-rose-300">
              Your budget leaves about {formatMoney(z.fundedMonthlyCents)} a month for this, so about {formatMoney(z.shortCents)} would still be owed
              when it&apos;s due. Whatever is left starts charging interest after {formatDate(z.endsOn)}.
            </p>
          )}
          {z.promoId != null && (
            <Disclosure className="mt-1" summary="Update">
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
            </Disclosure>
          )}
        </li>
      ))}
    </ul>
  );
}
