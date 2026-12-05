import { addPromotionAction, promotionProgressAction } from "@/app/actions/rewards";
import { DateField } from "@/components/date-field";
import { ActionForm } from "@/components/action-form";
import { Button, Card, cx, Empty, Input, Select } from "@/components/ui";
import { daysBetween, monthsBetween } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { deferredInterestCharge, deferredPromoMonths } from "@/core/payoff";
import type { RewardsData } from "@/services/rewards";

const KIND_LABEL: Record<string, string> = {
  intro_apr: "0% APR",
  balance_transfer: "Balance transfer",
  deferred_interest: "Deferred-interest financing",
  signup_bonus: "Sign-up bonus",
  other: "Promotion",
};

export function Promotions({ data }: { data: RewardsData }) {
  const rows = data.views.flatMap((v) => v.promotions.filter((p) => p.kind !== "activation").map((p) => ({ v, p })));
  return (
    <Card title="Promotions & split balances">
      {rows.length === 0 ? (
        <Empty>No promotions yet.</Empty>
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
                  <span className="text-sm">{KIND_LABEL[p.kind] ?? p.kind}</span>
                  {p.promoApr != null && p.kind !== "signup_bonus" && <span className="text-sm text-slate-500">{formatPct(p.promoApr)} APR</span>}
                  {p.endsOn && (
                    <span className={cx("ml-auto text-xs", live && days! <= 60 ? "font-medium text-amber-700 dark:text-amber-400" : "text-slate-500")}>
                      {days != null && days >= 0 ? `ends in ${days} days (${p.endsOn})` : `ended ${p.endsOn}`}
                    </span>
                  )}
                </div>

                {p.kind === "signup_bonus" && p.spendTargetCents ? (
                  <form action={promotionProgressAction} className="flex flex-wrap items-center gap-2 text-sm">
                    <input type="hidden" name="id" value={p.id} />
                    <div className="h-2 w-40 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                      <div className="h-full bg-green-600" style={{ width: `${Math.min(100, ((p.spendProgressCents ?? 0) / p.spendTargetCents) * 100)}%` }} />
                    </div>
                    <span className="text-xs text-slate-500">
                      {formatMoney(p.spendProgressCents ?? 0)} of {formatMoney(p.spendTargetCents)}
                    </span>
                    <Input name="spent" defaultValue={((p.spendProgressCents ?? 0) / 100).toFixed(2)} className="w-28" aria-label="Spent so far" />
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" name="completed" defaultChecked={p.completed} /> earned
                    </label>
                    <Button variant="secondary">Update</Button>
                  </form>
                ) : segment ? (
                  <>
                    <p className="text-xs text-slate-500">
                      {formatMoney(p.balanceCents ?? 0)} of the {formatMoney(v.balanceCents)} card balance is on this promo
                      {p.feeCents ? ` (transfer fee ${formatMoney(p.feeCents)})` : ""}.
                      {live && perMonth ? ` Pay about ${formatMoney(perMonth)}/mo to clear it by ${p.endsOn}.` : ""}
                      {p.kind !== "deferred_interest" && live ? ` After that it's ${formatPct(v.card.apr)}.` : ""}
                    </p>
                    {p.kind === "deferred_interest" && live && (p.balanceCents ?? 0) > 0 && (
                      <p className="text-xs font-medium text-rose-700 dark:text-rose-400">
                        If even $1 is left on {p.endsOn}, interest from the purchase date is charged
                        {backInterest ? ` — about ${formatMoney(backInterest)} at ${formatPct(p.retroApr!)}` : ""}.
                      </p>
                    )}
                    <form action={promotionProgressAction} className="flex flex-wrap items-center gap-2 text-sm">
                      <input type="hidden" name="id" value={p.id} />
                      <label className="text-xs text-slate-500">
                        Still owed on this promo
                        <Input name="owed" defaultValue={((p.balanceCents ?? 0) / 100).toFixed(2)} className="ml-2 w-28" aria-label="Still owed on this promo" />
                      </label>
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" name="completed" defaultChecked={p.completed} /> paid off
                      </label>
                      <Button variant="secondary">Update</Button>
                    </form>
                  </>
                ) : (
                  v.balanceCents > 0 && (
                    <p className="text-xs text-slate-500">
                      Applies to the whole card ({formatMoney(v.balanceCents)}) — pay it off before the promo ends to avoid {formatPct(v.card.apr)} APR.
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
    <details className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
      <summary className="cursor-pointer text-sm font-medium">Add a promotion or split balance</summary>
      <p className="mt-2 text-xs text-slate-500">
        A card can hold several balances at different rates — e.g. a 0% balance transfer next to regular purchases, or store-card financing.
        Enter the part of the balance on the promo; the rest is treated as regular purchases at the card&apos;s APR.
      </p>
      <ActionForm action={addPromotionAction} className="mt-3 grid gap-3 sm:grid-cols-3" resetOnSuccess>
        <label className="grid gap-1 text-sm">
          Card
          <Select name="creditCardId" required>
            {data.views.map((v) => (
              <option key={v.card.id} value={v.card.id}>
                {v.engine.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="grid gap-1 text-sm">
          Type
          <Select name="kind" defaultValue="balance_transfer">
            <option value="balance_transfer">Balance transfer</option>
            <option value="deferred_interest">Deferred-interest financing (store card)</option>
            <option value="intro_apr">0% on purchases</option>
            <option value="signup_bonus">Sign-up bonus</option>
          </Select>
        </label>
        <DateField label="Ends on" name="endsOn" required fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 6} />
        <label className="grid gap-1 text-sm">
          Amount owed on this promo
          <Input name="balance" inputMode="decimal" placeholder="e.g. 2500" />
          <span className="text-xs text-slate-500">Leave empty if it covers the whole card</span>
        </label>
        <label className="grid gap-1 text-sm">
          Promo APR %
          <Input name="promoApr" inputMode="decimal" defaultValue="0" />
        </label>
        <label className="grid gap-1 text-sm">
          Transfer fee
          <Input name="fee" inputMode="decimal" placeholder="balance transfer only" />
        </label>
        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-3 sm:grid-cols-3 dark:border-slate-800">
          <legend className="px-1 text-xs text-slate-500">Deferred-interest financing only</legend>
          <label className="grid gap-1 text-sm">
            Original purchase amount
            <Input name="original" inputMode="decimal" />
          </label>
          <DateField label="Purchase date" name="purchasedOn" fromYear={new Date().getFullYear() - 6} toYear={new Date().getFullYear()} />
          <label className="grid gap-1 text-sm">
            APR charged back if not paid in time %
            <Input name="retroApr" inputMode="decimal" placeholder="e.g. 30.99" />
          </label>
        </fieldset>
        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-3 sm:grid-cols-3 dark:border-slate-800">
          <legend className="px-1 text-xs text-slate-500">Sign-up bonus only</legend>
          <label className="grid gap-1 text-sm">
            Spend required
            <Input name="spendTarget" inputMode="decimal" />
          </label>
          <label className="grid gap-1 text-sm">
            Bonus value
            <Input name="bonusValue" inputMode="decimal" />
          </label>
        </fieldset>
        <div className="sm:col-span-3">
          <Button>Add</Button>
        </div>
      </ActionForm>
    </details>
  );
}
