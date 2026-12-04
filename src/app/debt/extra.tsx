"use client";

import { useMemo, useState } from "react";
import { Card, Input } from "@/components/ui";
import { orderDebts, paymentToPayOffBy, planPayoff, type Strategy } from "@/core/payoff";
import { addMonths, monthsBetween, type ISODate } from "@/core/dates";
import { formatMoney, toCents } from "@/core/money";
import type { DebtItem } from "@/services/debt";

const money = (c: number) => formatMoney(c);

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
        first: orderDebts(debts, s)[0]?.name,
      })),
    [debts, minimumsCents, extra],
  );

  return (
    <Card title="What if I add extra each month?">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        I can add $
        <Input type="number" min={0} step="1" value={text} onChange={(e) => setText(e.target.value)} className="w-28" aria-label="Extra per month in dollars" />
        / month on top of minimums ({money(minimumsCents)})
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {rows.map(({ s, base, more, first }) => (
          <div key={s} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
            <p className="font-medium capitalize">{s}</p>
            {!more.feasible ? (
              <p className="mt-1 text-rose-700 dark:text-rose-300">Still not payable at this amount.</p>
            ) : (
              <dl className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <dt className="text-xs text-slate-500">Debt-free</dt>
                  <dd className="font-semibold tabular-nums">{addMonths(today, more.months)}</dd>
                  <dd className="text-xs text-slate-500">{base.feasible ? `was ${addMonths(today, base.months)}` : "minimums never pay it off"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Saved</dt>
                  <dd className="font-semibold tabular-nums">
                    {base.feasible ? `${base.months - more.months} mo · ${money(base.totalInterestCents - more.totalInterestCents)}` : "—"}
                  </dd>
                  <dd className="text-xs text-slate-500">months · interest</dd>
                </div>
              </dl>
            )}
            {first && <p className="mt-2 text-xs text-slate-500">Extra goes to {first} first.</p>}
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
  const promoEnd = card.promoMonths != null && card.promoMonths > 0 && card.afterPromoApr != null ? addMonths(today, card.promoMonths) : null;
  const [date, setDate] = useState(promoEnd ?? addMonths(today, 12));
  const months = monthsBetween(today, date);
  const needed = useMemo(() => paymentToPayOffBy(card, months), [card, months]);

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
      <div>
        <p className="font-medium">{card.name}</p>
        <p className="text-xs text-slate-500">
          {money(card.balanceCents)}
          {promoEnd ? ` · promo ends ${promoEnd}` : ""}
        </p>
      </div>
      <label className="flex items-center gap-2">
        By
        <Input type="date" value={date} min={addMonths(today, 1)} onChange={(e) => e.target.value && setDate(e.target.value)} className="w-40" aria-label={`Pay off ${card.name} by`} />
      </label>
      <p className="tabular-nums">
        {needed == null ? (
          "Pick a date at least a month out."
        ) : (
          <>
            Needed <strong>{money(needed)}/mo</strong> vs current minimum {money(card.minPaymentCents)}
          </>
        )}
      </p>
    </div>
  );
}
