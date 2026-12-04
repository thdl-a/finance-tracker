"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, Input } from "@/components/ui";
import { compareStrategies, type PayoffResult } from "@/core/payoff";
import { extraPaymentImpact } from "@/core/amortization";
import { addMonths, type ISODate } from "@/core/dates";
import { formatMoney, formatPct, toCents } from "@/core/money";
import { summarizeDebts, type DebtItem } from "@/services/debt";

const money = (c: number) => formatMoney(c);

function monthsLabel(m: number) {
  const y = Math.floor(m / 12);
  const r = m % 12;
  return [y ? `${y} yr` : "", r || !y ? `${r} mo` : ""].filter(Boolean).join(" ");
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </Card>
  );
}

export function DebtPlanner({ debts, today }: { debts: DebtItem[]; today: ISODate }) {
  const sum = useMemo(() => summarizeDebts(debts), [debts]);
  const [budgetText, setBudgetText] = useState((sum.defaultBudgetCents / 100).toFixed(2));
  const parsed = Number(budgetText);
  const budgetCents = Number.isFinite(parsed) && budgetText.trim() !== "" ? toCents(parsed) : 0;

  const cmp = useMemo(() => compareStrategies(debts, budgetCents), [debts, budgetCents]);
  const belowMin = budgetCents < sum.minimumsCents;
  const date = (months: number) => addMonths(today, months);
  const notes = debts.flatMap((d) => d.notes.map((n) => `${d.name}: ${n}`));

  const chartData = useMemo(() => {
    const len = Math.max(cmp.avalanche.timeline.length, cmp.snowball.timeline.length);
    const at = (r: PayoffResult, i: number) => (i < r.timeline.length ? r.timeline[i] : r.feasible ? 0 : undefined);
    return [{ month: 0, avalanche: sum.totalCents / 100, snowball: sum.totalCents / 100 }].concat(
      Array.from({ length: len }, (_, i) => ({
        month: i + 1,
        avalanche: (at(cmp.avalanche, i) ?? NaN) / 100,
        snowball: (at(cmp.snowball, i) ?? NaN) / 100,
      })),
    );
  }, [cmp, sum.totalCents]);

  const loans = debts.filter((d) => d.kind === "loan");

  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Total debt" value={money(sum.totalCents)} hint={`${debts.length} account${debts.length === 1 ? "" : "s"}`} />
        <Stat label="Weighted average APR" value={formatPct(sum.weightedApr)} />
        <Stat label="Total monthly minimums" value={money(sum.minimumsCents)} />
      </div>

      {notes.length > 0 && (
        <ul className="grid gap-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <Card title="Monthly budget">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            Total paid toward debt each month
            <span className="flex items-center gap-1">
              $<Input type="number" min={0} step="0.01" inputMode="decimal" value={budgetText} onChange={(e) => setBudgetText(e.target.value)} className="w-32" aria-label="Monthly budget in dollars" />
            </span>
          </label>
          <input
            type="range"
            aria-label="Monthly budget slider"
            min={0}
            max={Math.max(Math.round(sum.defaultBudgetCents / 100) * 3, 100)}
            step={10}
            value={Math.min(parsed || 0, Math.max(Math.round(sum.defaultBudgetCents / 100) * 3, 100))}
            onChange={(e) => setBudgetText(e.target.value)}
            className="w-56"
          />
          <button type="button" className="text-xs underline" onClick={() => setBudgetText((sum.defaultBudgetCents / 100).toFixed(2))}>
            Reset to {money(sum.defaultBudgetCents)}
          </button>
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Default is your minimums ({money(sum.minimumsCents)}) plus current extra loan payments ({money(sum.extraCents)}). Minimums freed by paid-off debts roll into the next target.
        </p>
        {belowMin && (
          <p className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
            This budget is below the total minimum payments ({money(sum.minimumsCents)}). Raise it to compare strategies.
          </p>
        )}
      </Card>

      {!belowMin && (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <StrategyCard title="Avalanche" subtitle="Highest APR first" r={cmp.avalanche} date={date} best={cmp.avalanche.feasible && cmp.interestSavedByAvalancheCents >= 0} />
            <StrategyCard title="Snowball" subtitle="Smallest balance first" r={cmp.snowball} date={date} best={cmp.snowball.feasible && cmp.interestSavedByAvalancheCents < 0} />
          </div>
          {cmp.avalanche.feasible && cmp.snowball.feasible && (
            <p className="text-sm">
              {cmp.interestSavedByAvalancheCents > 0 ? (
                <>Avalanche saves <strong>{money(cmp.interestSavedByAvalancheCents)}</strong> in interest versus snowball
                {cmp.avalanche.months !== cmp.snowball.months && <> and finishes {monthsLabel(Math.abs(cmp.snowball.months - cmp.avalanche.months))} {cmp.avalanche.months < cmp.snowball.months ? "sooner" : "later"}</>}.</>
              ) : (
                <>Both strategies cost the same interest at this budget.</>
              )}
            </p>
          )}

          <Card title="Remaining balance over time">
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} minTickGap={24} tickFormatter={(m: number) => `${m}`} label={{ value: "Months from now", position: "insideBottom", offset: -2, fontSize: 11 }} height={36} />
                  <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v: number) => formatMoney(Math.round(v * 100), "USD", { compact: true })} />
                  <Tooltip formatter={(v) => money(Math.round(Number(v) * 100))} labelFormatter={(m) => `Month ${m} (${date(Number(m))})`} />
                  <Legend />
                  <Line name="Avalanche" type="monotone" dataKey="avalanche" stroke="#2563eb" strokeWidth={2} dot={false} isAnimationActive={false} />
                  <Line name="Snowball" type="monotone" dataKey="snowball" stroke="#d97706" strokeWidth={2} strokeDasharray="5 3" dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </>
      )}

      {loans.length > 0 && (
        <Card title="What if I pay extra on a loan?">
          <div className="grid gap-4">
            {loans.map((l) => (
              <LoanWhatIf key={l.id} loan={l} today={today} />
            ))}
          </div>
        </Card>
      )}

      <Card title="Your debts">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="py-1 pr-3">Account</th>
                <th className="py-1 pr-3 text-right">Balance</th>
                <th className="py-1 pr-3 text-right">APR</th>
                <th className="py-1 text-right">Minimum</th>
              </tr>
            </thead>
            <tbody>
              {debts.map((d) => (
                <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
                  <td className="py-1.5 pr-3">{d.name}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{money(d.balanceCents)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatPct(d.apr)}</td>
                  <td className="py-1.5 text-right tabular-nums">{money(d.minPaymentCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function StrategyCard({ title, subtitle, r, date, best }: { title: string; subtitle: string; r: PayoffResult; date: (m: number) => ISODate; best: boolean }) {
  return (
    <Card title={title} actions={best ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Lowest interest</span> : undefined}>
      <p className="-mt-2 mb-3 text-xs text-slate-500">{subtitle}</p>
      {!r.feasible ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          Not payable at this budget: payments do not cover interest, so balances never reach zero. Increase the monthly budget.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Debt-free date</dt>
              <dd className="font-semibold tabular-nums">{date(r.months)}</dd>
              <dd className="text-xs text-slate-500">{monthsLabel(r.months)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Total interest</dt>
              <dd className="font-semibold tabular-nums">{money(r.totalInterestCents)}</dd>
            </div>
          </dl>
          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">Payoff order</h3>
          <ol className="mt-1 grid gap-1 text-sm">
            {r.order.map((o, i) => (
              <li key={o.id} className="flex justify-between gap-2">
                <span>{i + 1}. {o.name}</span>
                <span className="tabular-nums text-slate-500">month {o.paidOffMonth} · {date(o.paidOffMonth)}</span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}

function LoanWhatIf({ loan, today }: { loan: DebtItem; today: ISODate }) {
  const [extraText, setExtraText] = useState("100");
  const extraCents = Math.max(0, toCents(Number(extraText) || 0));
  const first = addMonths(today, 1);
  const base = loan.minPaymentCents + loan.extraPaymentCents;
  const impact = useMemo(
    () => extraPaymentImpact({ balanceCents: loan.balanceCents, annualRate: loan.apr, paymentCents: base, firstPaymentDate: first }, extraCents),
    [loan.balanceCents, loan.apr, base, first, extraCents],
  );

  return (
    <div className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <div>
          <p className="font-medium">{loan.name}</p>
          <p className="text-xs text-slate-500">
            {money(loan.balanceCents)} at {formatPct(loan.apr)} · paying {money(base)}/mo
          </p>
        </div>
        <label className="flex items-center gap-2">
          Extra per month $
          <Input type="number" min={0} step="1" value={extraText} onChange={(e) => setExtraText(e.target.value)} className="w-28" aria-label={`Extra monthly payment for ${loan.name}`} />
        </label>
      </div>
      {!impact.base.paysOff ? (
        <p className="mt-3 text-sm text-rose-700 dark:text-rose-300">
          The current payment does not cover monthly interest, so this loan never pays off.
          {impact.accelerated.paysOff
            ? ` With the extra payment it pays off ${impact.accelerated.payoffDate} with ${money(impact.accelerated.totalInterestCents)} total interest.`
            : " Even with the extra payment it does not pay off; try a larger amount."}
        </p>
      ) : (
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-slate-500">Current payoff</dt>
            <dd className="font-semibold tabular-nums">{impact.base.payoffDate}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">New payoff</dt>
            <dd className="font-semibold tabular-nums">{impact.accelerated.payoffDate}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Months saved</dt>
            <dd className="font-semibold tabular-nums">{impact.monthsSaved}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Interest saved</dt>
            <dd className="font-semibold tabular-nums">{money(impact.interestSavedCents)}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
