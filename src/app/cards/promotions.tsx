import { addPromotionAction, promotionProgressAction } from "@/app/actions/rewards";
import { DateField } from "@/components/date-field";
import { ActionForm } from "@/components/action-form";
import { Button, Card, cx, Disclosure, Empty, Input, Select } from "@/components/ui";
import { daysBetween, formatDate, monthsBetween } from "@/core/dates";
import { formatMoney, formatPct } from "@/core/money";
import { deferredInterestCharge, deferredPromoMonths } from "@/core/payoff";
import type { RewardsData } from "@/services/rewards";

const KIND_LABEL: Record<string, string> = {
  intro_apr: "0% on purchases",
  balance_transfer: "Balance transfer",
  deferred_interest: "Store financing (no interest if paid in time)",
  signup_bonus: "Sign-up bonus",
  other: "Special rate",
};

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
                  <span className="text-sm">{KIND_LABEL[p.kind] ?? p.kind}</span>
                  {p.promoApr != null && p.kind !== "signup_bonus" && <span className="text-sm text-slate-500 dark:text-slate-400">{formatPct(p.promoApr)} interest rate</span>}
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
                    <label className="flex items-center gap-1 text-xs">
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
                      {p.kind !== "deferred_interest" && live ? ` After that it's ${formatPct(v.card.apr)}.` : ""}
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
                        <Input name="owed" defaultValue={((p.balanceCents ?? 0) / 100).toFixed(2)} className="ml-2 w-28" aria-label="Still owed at the special rate" />
                      </label>
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" name="completed" defaultChecked={p.completed} /> paid off
                      </label>
                      <Button variant="secondary">Update</Button>
                    </form>
                  </>
                ) : (
                  v.balanceCents > 0 && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Applies to the whole card ({formatMoney(v.balanceCents)}) — pay it off before the special rate ends to avoid {formatPct(v.card.apr)} interest.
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
            <option value="deferred_interest">Store financing (no interest if paid in time)</option>
            <option value="intro_apr">0% on purchases</option>
            <option value="signup_bonus">Sign-up bonus</option>
          </Select>
        </label>
        <DateField label="Ends on" name="endsOn" required fromYear={new Date().getFullYear() - 1} toYear={new Date().getFullYear() + 6} />
        <label className="grid gap-1 text-sm">
          Amount owed on this promo
          <Input name="balance" inputMode="decimal" placeholder="e.g. 2500" />
          <span className="text-xs text-slate-500 dark:text-slate-400">Just the part of the balance at the special rate. Leave empty if it covers the whole card.</span>
        </label>
        <label className="grid gap-1 text-sm">
          Special interest rate (%)
          <Input name="promoApr" inputMode="decimal" defaultValue="0" />
        </label>
        <label className="grid gap-1 text-sm">
          Transfer fee
          <Input name="fee" inputMode="decimal" placeholder="balance transfers only" />
        </label>
        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-3 sm:grid-cols-3 dark:border-slate-800">
          <legend className="px-1 text-xs text-slate-500 dark:text-slate-400">Store financing only</legend>
          <label className="grid gap-1 text-sm">
            Original purchase amount
            <Input name="original" inputMode="decimal" />
          </label>
          <DateField label="Purchase date" name="purchasedOn" fromYear={new Date().getFullYear() - 6} toYear={new Date().getFullYear()} />
          <label className="grid gap-1 text-sm">
            Interest rate charged if not paid in time (%)
            <Input name="retroApr" inputMode="decimal" placeholder="e.g. 30.99" />
          </label>
        </fieldset>
        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-3 sm:grid-cols-3 dark:border-slate-800">
          <legend className="px-1 text-xs text-slate-500 dark:text-slate-400">Sign-up bonus only</legend>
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
    </Disclosure>
    </div>
  );
}
