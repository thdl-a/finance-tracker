"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import Link from "next/link";
import { Button, ButtonLink, Card, Disclosure, Input } from "@/components/ui";
import { compareStrategies, type PayoffResult } from "@/core/payoff";
import { ExtraPanel, PayByDate, STRATEGY_LABEL } from "./extra";
import { addMonths, formatMonth, type ISODate } from "@/core/dates";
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

/** Chart ticks: now, then each January (every other one or so on a long chart), as months from today. */
function yearTicks(length: number, today: ISODate): number[] {
  const firstJanuary = 13 - Number(today.slice(5, 7));
  const every = Math.max(1, Math.ceil(length / 12 / 8)) * 12;
  const ticks = [0];
  for (let m = firstJanuary; m < length; m += every) if (m > 2) ticks.push(m);
  return ticks;
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card>
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {hint && <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</p>}
    </Card>
  );
}

/** The plan's own words about debt (services' plan, worded in page.tsx). */
export interface PlanSays {
  headline: string;
  zero: { id: string; name: string; text: string }[];
  /** 0% balances the plan pays off this cycle, from money you already have. */
  paidNow: { id: string; name: string }[];
  why: string[];
}

export function DebtPlanner({ debts, today, planSays, paidInFullCents }: { debts: DebtItem[]; today: ISODate; planSays: PlanSays; paidInFullCents: number }) {
  const all = useMemo(() => summarizeDebts(debts), [debts]);
  // The what-ifs start after the payoffs the plan makes now, so they never spread out a balance it clears.
  const whatIf = useMemo(() => debts.filter((d) => !planSays.paidNow.some((z) => z.id === String(d.id))), [debts, planSays]);
  const sum = useMemo(() => summarizeDebts(whatIf), [whatIf]);
  const [budgetText, setBudgetText] = useState((sum.defaultBudgetCents / 100).toFixed(2));
  const parsed = Number(budgetText);
  const budgetCents = Number.isFinite(parsed) && budgetText.trim() !== "" ? toCents(parsed) : 0;

  const cmp = useMemo(() => compareStrategies(whatIf, budgetCents), [whatIf, budgetCents]);
  const belowMin = budgetCents < sum.minimumsCents;
  // Estimates are by the month, so every date on this page is a month, worked out the same way.
  const month = (n: number) => formatMonth(addMonths(today, n).slice(0, 7));
  const notes = debts.flatMap((d) => [...d.notes, ...(d.rateNote && !planSays.zero.some((z) => z.id === String(d.id)) ? [d.rateNote] : [])].map((n) => `${d.name}: ${n}`));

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

  const best = cmp.cheapest;
  const first = best && cmp[best].firstExtra?.name;
  // A rate that's about to go up is why smallest-balance-first can win.
  const badge = (s: "avalanche" | "snowball") =>
    !cmp.avalanche.feasible || !cmp.snowball.feasible ? (best === s ? "Pays it off" : undefined) : cmp.interestSavedByAvalancheCents === 0 ? undefined : best === s ? "Lowest interest" : undefined;
  const clearedIn = (r: PayoffResult, id: DebtItem["id"]) => r.order.find((o) => o.id === id)?.paidOffMonth ?? Infinity;
  const risingRate = whatIf.find((d) => d.promoMonths != null && (d.afterPromoApr ?? 0) > d.apr && clearedIn(cmp.snowball, d.id) < clearedIn(cmp.avalanche, d.id));

  return (
    <div className="grid gap-6">
      <section className="rounded-xl border border-blue-200 bg-blue-50 p-5 dark:border-blue-900 dark:bg-blue-950">
        {/* The headline is the plan's own order, so this page never contradicts the dashboard. */}
        <p className="text-lg font-semibold text-pretty text-slate-900 dark:text-slate-100">{planSays.headline}</p>
        {planSays.zero.map((z) => (
          <p key={z.id} className="mt-1 text-sm text-slate-700 dark:text-slate-300">
            <span className="font-medium">{z.name} (0%):</span> {z.text}
          </p>
        ))}
        {whatIf.length === 0 ? (
          <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">After that you&apos;re debt-free.</p>
        ) : belowMin ? (
          <p className="mt-3 text-sm font-medium text-rose-800 dark:text-rose-200">
            What-if: your monthly amount is less than your minimum payments ({money(sum.minimumsCents)}). Raise it below.
          </p>
        ) : best ? (
          <p className="mt-3 text-sm text-slate-700 dark:text-slate-300">
            What-if: at {money(budgetCents)} a month{first && <>, with anything extra going to {first} first</>}, you&apos;d be debt-free by <strong>{month(cmp[best].months)}</strong>. {planSays.paidNow.length > 0 && <>It counts {planSays.paidNow.map((z) => z.name).join(" and ")} as paid off now.</>}
          </p>
        ) : (
          <p className="mt-3 text-sm font-medium text-rose-800 dark:text-rose-200">
            What-if: at {money(budgetCents)} a month, interest grows faster than you pay it off. Try a higher amount below.
          </p>
        )}
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          <Link href="/" className="inline-flex items-center font-medium underline pointer-coarse:min-h-11">
            Your plan decides how much extra goes to debt each paycheck →
          </Link>
        </p>
        {planSays.why.length > 0 && (
          <Disclosure className="mt-1" summary="Why this order">
            <ul className="grid gap-1 text-sm text-slate-700 dark:text-slate-300">
              {planSays.why.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </Disclosure>
        )}
      </section>

      {notes.length > 0 && (
        <ul className="grid gap-1 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}

      <Card title="Your debts">
        {/* Phones: one row per debt, the numbers under its name. */}
        <ul className="divide-y divide-slate-100 text-sm sm:hidden dark:divide-slate-800">
          {debts.map((d) => {
            const href = editHref(d.id);
            return (
              <li key={d.id} className="py-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="min-w-0 font-medium">{d.name}</span>
                  {href && (
                    <ButtonLink href={href} variant="ghost" size="sm" aria-label={`Edit ${d.name}`}>
                      Edit
                    </ButtonLink>
                  )}
                </div>
                <dl className="mt-1 grid grid-cols-3 gap-2 text-xs text-slate-600 dark:text-slate-400">
                  <div>
                    <dt>Balance</dt>
                    <dd className="text-sm tabular-nums text-slate-900 dark:text-slate-100">{money(d.balanceCents)}</dd>
                  </div>
                  <div>
                    <dt>Interest rate</dt>
                    <dd className="text-sm tabular-nums text-slate-900 dark:text-slate-100">{formatPct(d.apr)}</dd>
                  </div>
                  <div>
                    <dt>Minimum</dt>
                    <dd className="text-sm tabular-nums text-slate-900 dark:text-slate-100">{money(d.minPaymentCents)}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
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

      {/* The page's purpose, so it's open; the summary folds it away. */}
      <Disclosure open summary="Compare options">
        <div className="grid gap-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Debt you're paying down"
              value={money(all.totalCents)}
              hint={paidInFullCents > 0 ? `Leaves out ${money(paidInFullCents)} on cards you pay in full, which the Dashboard's total counts` : `${debts.length} account${debts.length === 1 ? "" : "s"}`}
            />
            <Stat label="Average interest rate" value={formatPct(all.weightedApr)} />
            <Stat label="Minimum payments each month" value={money(all.minimumsCents)} />
          </div>

          {whatIf.length > 0 && (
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
                className="w-56 accent-blue-700 pointer-coarse:h-11 dark:accent-blue-400"
              />
              <Button type="button" variant="ghost" size="sm" onClick={() => setBudgetText((sum.defaultBudgetCents / 100).toFixed(2))}>
                Reset to {money(sum.defaultBudgetCents)}
              </Button>
            </div>
            <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
              We start with your minimum payments ({money(sum.minimumsCents)}) plus the extra you already pay on loans ({money(sum.extraCents)}). When
              a debt is paid off, its payment moves to the next one.{planSays.paidNow.length > 0 && ` ${planSays.paidNow.map((z) => z.name).join(" and ")} isn't in these numbers: your plan pays it off now.`}
            </p>
            {belowMin && (
              <p className="mt-3 rounded-lg border border-rose-300 bg-rose-50 p-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950 dark:text-rose-200">
                That&apos;s less than your minimum payments ({money(sum.minimumsCents)}). Enter at least {money(sum.minimumsCents)}.
              </p>
            )}
          </Card>
          )}

          {whatIf.length > 0 && !belowMin && (
            <>
              <div className="grid gap-4 lg:grid-cols-2">
                <StrategyCard
                  title={STRATEGY_LABEL.avalanche}
                  subtitle="Also called avalanche"
                  r={cmp.avalanche}
                  month={month}
                  badge={badge("avalanche")}
                />
                <StrategyCard
                  title={STRATEGY_LABEL.snowball}
                  subtitle="Quick wins · also called snowball"
                  r={cmp.snowball}
                  month={month}
                  badge={badge("snowball")}
                />
              </div>
              {cmp.avalanche.feasible && cmp.snowball.feasible && (
                <p className="max-w-prose text-sm">
                  {cmp.interestSavedByAvalancheCents === 0 ? (
                    "Both ways cost the same interest at this amount."
                  ) : (
                    <>
                      {STRATEGY_LABEL[best!]} costs <strong>{money(Math.abs(cmp.interestSavedByAvalancheCents))}</strong> less interest
                      {cmp.avalanche.months !== cmp.snowball.months && (
                        <>
                          {" "}
                          and finishes {monthsLabel(Math.abs(cmp.snowball.months - cmp.avalanche.months))} {cmp[best!].months < cmp[best === "avalanche" ? "snowball" : "avalanche"].months ? "sooner" : "later"}
                        </>
                      )}
                      .
                      {best === "snowball" && risingRate && <> That&apos;s because {risingRate.name} is at a low rate that&apos;s about to go up, and this order clears it sooner.</>}
                    </>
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
                        ticks={yearTicks(chartData.length, today)}
                        interval="preserveStartEnd"
                        tickFormatter={(m: number) => (m === 0 ? "Now" : addMonths(today, m).slice(0, 4))}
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
                      <Tooltip formatter={(v) => money(Math.round(Number(v) * 100))} labelFormatter={(m) => (Number(m) === 0 ? "Now" : month(Number(m)))} />
                      <Legend wrapperStyle={{ fontSize: 13 }} iconType="plainline" />
                      <Line
                        name={STRATEGY_LABEL.avalanche}
                        type="monotone"
                        dataKey="avalanche"
                        stroke="var(--chart-main)"
                        strokeWidth={2}
                        dot={false}
                        isAnimationActive={false}
                      />
                      <Line
                        name={STRATEGY_LABEL.snowball}
                        type="monotone"
                        dataKey="snowball"
                        stroke="var(--color-amber-500)"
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

          {whatIf.length > 0 && <ExtraPanel debts={whatIf} minimumsCents={sum.minimumsCents} today={today} />}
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
  month,
  badge,
}: {
  title: string;
  subtitle: string;
  r: PayoffResult;
  month: (m: number) => string;
  badge?: string;
}) {
  return (
    <Card
      title={title}
      actions={
        badge ? (
          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
            {badge}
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
              <dt className="text-xs text-slate-500 dark:text-slate-400">Debt-free by</dt>
              <dd className="font-semibold tabular-nums">{month(r.months)}</dd>
              <dd className="text-xs text-slate-500 dark:text-slate-400">{monthsLabel(r.months)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500 dark:text-slate-400">Total interest</dt>
              <dd className="font-semibold tabular-nums">{money(r.totalInterestCents)}</dd>
            </div>
          </dl>
          {r.firstExtra && <p className="mt-3 text-sm">Anything extra goes to {r.firstExtra.name} first.</p>}
          <h3 className="mt-4 text-xs font-semibold text-slate-600 dark:text-slate-400">When each one is paid off</h3>
          <ol className="mt-1 grid gap-1 text-sm">
            {r.order.map((o, i) => (
              <li key={o.id} className="flex justify-between gap-2">
                <span>
                  {i + 1}. {o.name}
                </span>
                <span className="tabular-nums text-slate-500 dark:text-slate-400">
                  {month(o.paidOffMonth)}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}
