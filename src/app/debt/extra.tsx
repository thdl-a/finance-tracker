"use client";

import { useMemo, useState } from "react";
import { Card, Input } from "@/components/ui";
import { paymentToPayOffBy, planPayoff, type Strategy } from "@/core/payoff";
import { addMonths, formatDate, formatMonth, monthsBetween, type ISODate } from "@/core/dates";
import { formatMoney, toCents } from "@/core/money";
import type { DebtItem } from "@/services/debt";

const money = (c: number) => formatMoney(c);

export const STRATEGY_LABEL: Record<Strategy, string> = {
  avalanche: "Highest interest first",
  snowball: "Smallest balance first",
};

/** "I can add $X/month": minimums only vs minimums + X, per strategy. */
export function ExtraPanel({ debts, minimumsCents, today }: { debts: DebtItem[]; minimumsCents: number; today: ISODate }) {
  const [text, setText] = useState("100");
  const extra = Math.max(0, toCents(Number(text) || 0));
  const rows = useMemo(
    () =>
      (["avalanche", "snowball"] as Strategy[]).map((s) => ({
        s,
        base: planPayoff(debts, minimumsCents, s),
        more: planPayoff(debts, minimumsCents + extra, s),
      })),
    [debts, minimumsCents, extra],
  );

  const month = (n: number) => formatMonth(addMonths(today, n).slice(0, 7));

  return (
    <Card title="What if I add extra each month?">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        I can add $
        <Input
          type="number"
          min={0}
          step="1"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-28"
          aria-label="Extra per month in dollars"
        />
        a month on top of your minimum payments ({money(minimumsCents)})
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {rows.map(({ s, base, more }) => (
          <div key={s} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
            <p className="font-medium">{STRATEGY_LABEL[s]}</p>
            {!more.feasible ? (
              <p className="mt-1 text-rose-700 dark:text-rose-300">At this amount, interest grows faster than you pay it off. Try a higher amount.</p>
            ) : (
              <dl className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">Debt-free by</dt>
                  <dd className="font-semibold tabular-nums">{month(more.months)}</dd>
                  <dd className="text-xs text-slate-500 dark:text-slate-400">
                    {base.feasible ? `${month(base.months)} with minimums only` : "minimums never pay it off"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500 dark:text-slate-400">You&apos;d save</dt>
                  <dd className="font-semibold tabular-nums">
                    {base.feasible
                      ? `${base.months - more.months} month${base.months - more.months === 1 ? "" : "s"} sooner · ${money(base.totalInterestCents - more.totalInterestCents)} less interest`
                      : "—"}
                  </dd>
                </div>
              </dl>
            )}
            {more.firstExtra && <p className="mt-2 text-xs text-slate-600 dark:text-slate-400">Anything extra goes to {more.firstExtra.name} first.</p>}
          </div>
        ))}
      </div>
    </Card>
  );
}

/** Per credit card: monthly payment needed to clear it by a chosen date. */
export function PayByDate({ cards, today }: { cards: DebtItem[]; today: ISODate }) {
  return (
    <Card title="Pay a card off by a date">
      <div className="grid gap-3">
        {cards.map((c) => (
          <CardTarget key={c.id} card={c} today={today} />
        ))}
      </div>
    </Card>
  );
}

function CardTarget({ card, today }: { card: DebtItem; today: ISODate }) {
  const promoEnd = card.afterPromoApr != null && card.promoEndsOn && card.promoEndsOn > addMonths(today, 1) ? card.promoEndsOn : null;
  const [date, setDate] = useState(promoEnd ?? addMonths(today, 12));
  const months = monthsBetween(today, date);
  const needed = useMemo(() => paymentToPayOffBy(card, months), [card, months]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
      <div>
        <p className="font-medium">{card.name}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {money(card.balanceCents)}
          {promoEnd ? ` · special rate ends ${formatDate(promoEnd)}` : ""}
        </p>
      </div>
      <label className="flex items-center gap-2">
        By
        <Input
          type="date"
          value={date}
          min={addMonths(today, 1)}
          onChange={(e) => e.target.value && setDate(e.target.value)}
          className="w-40"
          aria-label={`Pay off ${card.name} by`}
        />
      </label>
      <p className="tabular-nums">
        {needed == null ? (
          "Pick a date at least a month out."
        ) : (
          <>
            Pay <strong>{money(needed)}{months === 1 ? " in one payment" : " a month"}</strong> to clear it by then (minimum is {money(card.minPaymentCents)})
          </>
        )}
      </p>
    </div>
  );
}
