import { ActionForm } from "@/components/action-form";
import { MoneyField } from "@/components/field";
import { Button, cx, Disclosure } from "@/components/ui";
import { formatDate } from "@/core/dates";
import { formatMoney } from "@/core/money";
import { zeroAdvice, type ZeroOffer } from "@/core/plan";
import { setPromoSetAsideAction } from "@/app/actions/plan";

/** 0% offers: what to pay and when, in the plan's own words (zeroAdvice), and the money set aside for it. */
export function ZeroOffers({ offers }: { offers: ZeroOffer[] }) {
  return (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {offers.map((z) => (
        <li key={z.debtId} className="py-3 first:pt-0 last:pb-0">
          <div className="flex items-baseline justify-between gap-x-4">
            <span className="min-w-0 font-medium">{z.name}</span>
            <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">{formatMoney(z.balanceCents)} left</span>
          </div>
          <p className={cx("mt-0.5 max-w-prose text-sm", z.shortCents > 0 ? "text-rose-700 dark:text-rose-300" : "text-slate-700 dark:text-slate-300")}>{zeroAdvice(z)}</p>
          <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-400">
            0% until {formatDate(z.endsOn)}
            {z.promoId != null && <> · set aside so far {formatMoney(z.setAsideCents)}</>}
          </p>
          {z.promoId != null && (
            <Disclosure className="mt-1" summary="Update what you've set aside">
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
