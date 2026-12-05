"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Link from "next/link";
import { Button, ButtonLink, Card, Disclosure, Input } from "@/components/ui";
import { compareStrategies, orderDebts, type PayoffResult } from "@/core/payoff";
import { ExtraPanel, PayByDate, STRATEGY_LABEL } from "./extra";
import { addMonths, formatDate, formatMonth, type ISODate } from "@/core/dates";
import { formatMoney, formatPct, toCents } from "@/core/money";
import { summarizeDebts, type DebtItem } from "@/services/debt";

const money = (c: number) => formatMoney(c);

function monthsLabel(m: number) {
  const y = Math.floor(m / 12);
  const r = m % 12;
  return [y ? `${y} yr` : "", r || !y ? `${r} mo` : ""].filter(Boolean).join(" ");
}

/** Where to edit a debt in Setup, from its id: card-<id>, card-<id>-promo-<x> or loan-<id>. */
function editHref(id: string | number): string | null {
  const card = /^card-(\d+)/.exec(String(id));
  if (card) return `/setup?step=cards&edit=${card[1]}`;
  const loan = /^loan-(\d+)$/.exec(String(id));
  if (loan) return `/setup?step=loans&edit=${loan[1]}`;
  return null;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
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
  const date = (months: number) => formatDate(addMonths(today, months));
  const notes = debts.flatMap((d) => d.notes.map((n) => `${d.name}: ${n}`));

  const chartData = useMemo(() => {
    const len = Math.max(cmp.avalanche.timeline.length, cmp.snowball.timeline.length);
    const at = (r: PayoffResult, i: number) => (i < r.timeline.length ? r.timeline[i] : r.feasible ? 0 : undefined);
    return [
      {
        month: 0,
        avalanche: sum.totalCents / 100,
        snowball: sum.totalCents / 100,
      },
    ].concat(
      Array.from({ length: len }, (_, i) => ({
        month: i + 1,
        avalanche: (at(cmp.avalanche, i) ?? NaN) / 100,
        snowball: (at(cmp.snowball, i) ?? NaN) / 100,
      })),
    );
  }, [cmp, sum.totalCents]);

  const cards = debts.filter((d) => d.kind === "card");

  const best =
    cmp.avalanche.feasible && cmp.interestSavedByAvalancheCents >= 0
      ? "avalanche"
      : cmp.snowball.feasible
        ? "snowball"
        : cmp.avalanche.feasible
          ? "avalanche"
          : null;
  const firstTarget = best ? orderDebts(debts, best)[0]?.name : undefined;

  return (
    <div className="grid gap-6">
      <section className="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-900 dark:bg-blue-950">
        {belowMin ? (
          <p className="text-lg font-semibold text-rose-800 dark:text-rose-200">
            Your monthly amount is less than your minimum payments ({money(sum.minimumsCents)}). Raise it under Compare options.
          </p>
        ) : best ? (
          <p className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Pay {money(budgetCents)} a month toward debt. Put anything extra on <strong>{firstTarget}</strong>. Debt-free by{" "}
            <strong>{formatMonth(addMonths(today, cmp[best].months).slice(0, 7))}</strong>.
          </p>
        ) : (
          <p className="text-lg font-semibold text-rose-800 dark:text-rose-200">
            At {money(budgetCents)} a month, interest grows faster than you pay it off. Try a higher amount under Compare options.
          </p>
        )}
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          These are estimates; nothing here is saved.{" "}
          <Link href="/" className="font-medium underline">
            Your plan decides how much extra goes to debt each paycheck →
          </Link>
        </p>
      </section>

      {notes.length > 0 && (
        <ul className="grid gap-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <Card title="Your debts">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-sm text-slate-600 dark:text-slate-400">
              <tr>
                <th className="py-1 pr-3 font-medium">Account</th>
                <th className="py-1 pr-3 text-right font-medium">Balance</th>
                <th className="py-1 pr-3 text-right font-medium">Interest rate</th>
                <th className="py-1 pr-3 text-right font-medium">Minimum</th>
                <th className="py-1 text-right font-medium">
                  <span className="sr-only">Edit</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {debts.map((d) => {
                const href = editHref(d.id);
                return (
                  <tr key={d.id} className="border-t border-slate-100 dark:border-slate-800">
                    <td className="py-1.5 pr-3">{d.name}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(d.balanceCents)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{formatPct(d.apr)}</td>
                    <td className="py-1.5 pr-3 text-right tabular-nums">{money(d.minPaymentCents)}</td>
                    <td className="py-1.5 text-right">
                      {href && (
                        <ButtonLink href={href} variant="ghost" size="sm" aria-label={`Edit ${d.name}`}>
                          Edit
                        </ButtonLink>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Disclosure summary="Compare options">
        <div className="grid gap-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat label="Total debt" value={money(sum.totalCents)} hint={`${debts.length} account${debts.length === 1 ? "" : "s"}`} />
            <Stat label="Average interest rate" value={formatPct(sum.weightedApr)} />
            <Stat label="Minimum payments each month" value={money(sum.minimumsCents)} />
          </div>

          <Card title="How much you can pay toward debt each month">
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                Total paid toward debt each month
                <span className="flex items-center gap-1">
                  $
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    inputMode="decimal"
                    value={budgetText}
                    onChange={(e) => setBudgetText(e.target.value)}
                    className="w-32"
                  />
                </span>
              </label>
              <input
                type="range"
                aria-label="Amount paid toward debt each month, slider"
                min={0}
                max={Math.max(Math.round(sum.defaultBudgetCents / 100) * 3, 100)}
                step={10}
                value={Math.min(parsed || 0, Math.max(Math.round(sum.defaultBudgetCents / 100) * 3, 100))}
                onChange={(e) => setBudgetText(e.target.value)}
                className="w-56"
              />
              <Button type="button" variant="ghost" size="sm" onClick={() => setBudgetText((sum.defaultBudgetCents / 100).toFixed(2))}>
                Reset to {money(sum.defaultBudgetCents)}
              </Button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              We start with your minimum payments ({money(sum.minimumsCents)}) plus the extra you already pay on loans ({money(sum.extraCents)}). When
              a debt is paid off, its payment moves to the next one.
            </p>
            {belowMin && (
              <p className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
                That&apos;s less than your minimum payments ({money(sum.minimumsCents)}). Enter at least {money(sum.minimumsCents)}.
              </p>
            )}
          </Card>

          {!belowMin && (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <StrategyCard
                  title={STRATEGY_LABEL.avalanche}
                  subtitle="Saves the most money · also called avalanche"
                  r={cmp.avalanche}
                  date={date}
                  best={cmp.avalanche.feasible && cmp.interestSavedByAvalancheCents >= 0}
                />
                <StrategyCard
                  title={STRATEGY_LABEL.snowball}
                  subtitle="Quick wins · also called snowball"
                  r={cmp.snowball}
                  date={date}
                  best={cmp.snowball.feasible && cmp.interestSavedByAvalancheCents < 0}
                />
              </div>
              {cmp.avalanche.feasible && cmp.snowball.feasible && (
                <p className="text-sm">
                  {cmp.interestSavedByAvalancheCents > 0 ? (
                    <>
                      Paying highest interest first saves <strong>{money(cmp.interestSavedByAvalancheCents)}</strong> in interest compared with
                      smallest balance first
                      {cmp.avalanche.months !== cmp.snowball.months && (
                        <>
                          {" "}
                          and finishes {monthsLabel(Math.abs(cmp.snowball.months - cmp.avalanche.months))}{" "}
                          {cmp.avalanche.months < cmp.snowball.months ? "sooner" : "later"}
                        </>
                      )}
                      .
                    </>
                  ) : (
                    <>Both ways cost the same interest at this amount.</>
                  )}
                </p>
              )}

              <Card title="Remaining balance over time">
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
                      <XAxis
                        dataKey="month"
                        tick={{ fontSize: 11 }}
                        minTickGap={24}
                        tickFormatter={(m: number) => `${m}`}
                        label={{
                          value: "Months from now",
                          position: "insideBottom",
                          offset: -2,
                          fontSize: 11,
                        }}
                        height={36}
                      />
                      <YAxis
                        tick={{ fontSize: 11 }}
                        width={64}
                        tickFormatter={(v: number) =>
                          formatMoney(Math.round(v * 100), "USD", {
                            compact: true,
                          })
                        }
                      />
                      <Tooltip formatter={(v) => money(Math.round(Number(v) * 100))} labelFormatter={(m) => `Month ${m} (${date(Number(m))})`} />
                      <Legend />
                      <Line
                        name={STRATEGY_LABEL.avalanche}
                        type="monotone"
                        dataKey="avalanche"
                        stroke="#2563eb"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        name={STRATEGY_LABEL.snowball}
                        type="monotone"
                        dataKey="snowball"
                        stroke="#d97706"
                        strokeWidth={2}
                        strokeDasharray="5 3"
                        dot={false}
                        isAnimationActive={false}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </>
          )}

          <ExtraPanel debts={debts} minimumsCents={sum.minimumsCents} today={today} />
          {cards.length > 0 && <PayByDate cards={cards} today={today} />}
        </div>
      </Disclosure>
    </div>
  );
}

function StrategyCard({
  title,
  subtitle,
  r,
  date,
  best,
}: {
  title: string;
  subtitle: string;
  r: PayoffResult;
  date: (m: number) => ISODate;
  best: boolean;
}) {
  return (
    <Card
      title={title}
      actions={
        best ? (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            Lowest interest
          </span>
        ) : undefined
      }
    >
      <p className="-mt-2 mb-3 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
      {!r.feasible ? (
        <p className="rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
          At this amount, interest grows faster than you pay it off. Try a higher amount.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Debt-free date</dt>
              <dd className="font-semibold tabular-nums">{date(r.months)}</dd>
              <dd className="text-xs text-slate-500 dark:text-slate-400">{monthsLabel(r.months)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Total interest</dt>
              <dd className="font-semibold tabular-nums">{money(r.totalInterestCents)}</dd>
            </div>
          </dl>
          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Payoff order</h3>
          <ol className="mt-1 grid gap-1 text-sm">
            {r.order.map((o, i) => (
              <li key={o.id} className="flex justify-between gap-2">
                <span>
                  {i + 1}. {o.name}
                </span>
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  month {o.paidOffMonth} · {date(o.paidOffMonth)}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}
