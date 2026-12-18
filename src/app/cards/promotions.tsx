import { addPromotionAction, promotionProgressAction } from "@/app/actions/rewards";
import { PromotionFields } from "./promo-fields";
import { ActionForm } from "@/components/action-form";
import { Button, Card, cx, Disclosure, Empty, Input } from "@/components/ui";
import { daysBetween, formatDate, monthsBetween } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { deferredInterestCharge, deferredPromoMonths } from "@/core/payoff";
import type { RewardsData } from "@/services/rewards";

/** What the offer is, with its rate: "0% on purchases", "Balance transfer at 3.99%". */
function offerLabel(p: RewardsData["views"][number]["promotions"][number]): string {
  const at = (what: string) => (p.promoApr != null ? `${what} at ${formatPct(p.promoApr)}` : what);
  switch (p.kind) {
    case "intro_apr":
      return `${formatPct(p.promoApr ?? 0)} on purchases`;
    case "balance_transfer":
      return at("Balance transfer");
    case "deferred_interest":
      return p.promoApr ? at("Store financing") : "Store financing (no interest if paid in time)";
    case "signup_bonus":
      return "Sign-up bonus";
    default:
      return at("Special rate");
  }
}

/** The card's regular APR, or a plain phrase when it isn't added yet. */
const regularRate = (apr: number | null) => (apr == null ? "the card's regular rate" : formatPct(apr));

export function Promotions({ data }: { data: RewardsData }) {
  const rows = data.views.flatMap((v) => v.promotions.filter((p) => p.kind !== "activation").map((p) => ({ v, p })));
  return (
    <Card title="Special rates">
      <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
        Some cards have part of the balance at a special rate (like 0% for a year). Enter just that part so your payoff plan is accurate.
      </p>
      {rows.length === 0 ? (
        <Empty>No special rates entered. Have a 0% offer, balance transfer or store financing? Add it below so you&apos;re warned before it ends.</Empty>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-800">
          {rows.map(({ v, p }) => {
            const days = p.endsOn ? daysBetween(data.today, p.endsOn) : null;
            const live = !p.completed && days != null && days >= 0;
            const segment = p.balanceCents != null;
            const monthsLeft = p.endsOn ? Math.max(1, monthsBetween(data.today, p.endsOn)) : null;
            const perMonth = segment && monthsLeft ? Math.ceil((p.balanceCents ?? 0) / monthsLeft) : null;
            const backInterest =
              p.kind === "deferred_interest" && p.retroApr != null && p.endsOn
                ? deferredInterestCharge(p.originalAmountCents ?? p.balanceCents ?? 0, p.retroApr, deferredPromoMonths({ purchasedOn: p.purchasedOn, startsOn: p.startsOn, endsOn: p.endsOn, today: data.today }, monthsBetween))
                : null;
            return (
              <li key={p.id} className={cx("grid gap-2 py-3", p.completed && "opacity-60")}>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="font-medium">{v.engine.name}</span>
                  <span className="text-sm">{offerLabel(p)}</span>
                  {p.endsOn && (
                    <span className={cx("ml-auto text-xs", live && days! <= 60 ? "font-medium text-amber-700 dark:text-amber-400" : "text-slate-500")}>
                      {days != null && days >= 0 ? `ends in ${days} days (${formatDate(p.endsOn)})` : `ended ${formatDate(p.endsOn)}`}
                    </span>
                  )}
                </div>

                {p.kind === "signup_bonus" && p.spendTargetCents ? (
                  <form action={promotionProgressAction} className="flex flex-wrap items-center gap-2 text-sm">
                    <input type="hidden" name="id" value={p.id} />
                    <div className="h-2 w-40 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                      <div className="h-full bg-green-600" style={{ width: `${Math.min(100, ((p.spendProgressCents ?? 0) / p.spendTargetCents) * 100)}%` }} />
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {formatMoney(p.spendProgressCents ?? 0)} of {formatMoney(p.spendTargetCents)}
                    </span>
                    <Input name="spent" defaultValue={((p.spendProgressCents ?? 0) / 100).toFixed(2)} className="w-28" aria-label="Spent so far" />
                    <label className="flex items-center gap-1.5 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2">
                      <input type="checkbox" name="completed" defaultChecked={p.completed} /> earned
                    </label>
                    <Button variant="secondary">Update</Button>
                  </form>
                ) : segment ? (
                  <>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {formatMoney(p.balanceCents ?? 0)} of the {formatMoney(v.balanceCents)} card balance is on this special rate
                      {p.feeCents ? ` (transfer fee ${formatMoney(p.feeCents)})` : ""}.
                      {live && perMonth ? ` Pay about ${formatMoney(perMonth)}/mo to clear it by ${formatDate(p.endsOn!)}.` : ""}
                      {p.kind !== "deferred_interest" && live ? ` After that it's ${regularRate(v.card.apr)}.` : ""}
                    </p>
                    {p.kind === "deferred_interest" && live && (p.balanceCents ?? 0) > 0 && (
                      <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                        If even $1 is left on {formatDate(p.endsOn!)}, interest from the purchase date is added all at once
                        {backInterest ? ` — about ${formatMoney(backInterest)} at ${formatPct(p.retroApr!)}` : ""}.
                      </p>
                    )}
                    <form action={promotionProgressAction} className="flex flex-wrap items-center gap-2 text-sm">
                      <input type="hidden" name="id" value={p.id} />
                      <label className="text-xs text-slate-500 dark:text-slate-400">
                        Still owed at the special rate
                        <Input name="owed" defaultValue={((p.balanceCents ?? 0) / 100).toFixed(2)} className="ml-2 w-28 text-slate-900 dark:text-slate-100" aria-label="Still owed at the special rate" />
                      </label>
                      <label className="flex items-center gap-1.5 text-xs pointer-coarse:min-h-11 pointer-coarse:px-2">
                        <input type="checkbox" name="completed" defaultChecked={p.completed} /> paid off
                      </label>
                      <Button variant="secondary">Update</Button>
                    </form>
                  </>
                ) : (
                  v.balanceCents > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Applies to the whole card ({formatMoney(v.balanceCents)}) — pay it off before the special rate ends to avoid {regularRate(v.card.apr)} interest.
                    </p>
                  )
                )}
              </li>
            );
          })}
        </ul>
      )}
      <AddPromotion data={data} />
    </Card>
  );
}

function AddPromotion({ data }: { data: RewardsData }) {
  return (
    <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
    <Disclosure summary="Add a promotion or split balance">
      <p className="text-sm text-slate-600 dark:text-slate-400">
        A card can hold several balances at different rates, like a 0% balance transfer next to regular purchases, or store-card financing.
        Enter the part of the balance at the special rate; the rest is treated as regular purchases at the card&apos;s interest rate.
      </p>
      <ActionForm action={addPromotionAction} className="mt-3 grid gap-3 sm:grid-cols-3" resetOnSuccess>
        <PromotionFields cards={data.views.map((v) => ({ id: v.card.id, name: v.engine.name }))} />
        <div className="sm:col-span-3">
          <Button>Add</Button>
        </div>
      </ActionForm>
    </Disclosure>
    </div>
  );
}
