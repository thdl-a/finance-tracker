"use client";

import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, Input, Select } from "@/components/ui";
import { Field } from "@/components/field";
import { formatMoney } from "@/core/money";
import { monthsBetween } from "@/core/dates";
import { projectBalance } from "@/core/retirement";
import type { ProjectionSeed } from "@/services/retirement";

/** Years to project: until the goal date if it's in the future, else 30. */
export function defaultYears(goalDate: string | null, now: string): number {
  if (!goalDate) return 30;
  const months = monthsBetween(now, goalDate);
  return months > 0 ? Math.min(60, Math.max(1, Math.ceil(months / 12))) : 30;
}

/** A far-off amount, rounded so it doesn't look exact: "$953K", "$1.23M". */
export function roughMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", minimumFractionDigits: 0, maximumSignificantDigits: 3 }).format(cents / 100);
}

export function ProjectionChart({ seeds, now }: { seeds: ProjectionSeed[]; now: string }) {
  const [id, setId] = useState(seeds[0]?.id ?? 0);
  const seed = seeds.find((s) => s.id === id) ?? seeds[0];
  if (!seed) return null;
  return <Inner key={seed.id} seed={seed} seeds={seeds} now={now} onSelect={setId} />;
}

function Inner({ seed, seeds, now, onSelect }: { seed: ProjectionSeed; seeds: ProjectionSeed[]; now: string; onSelect: (id: number) => void }) {
  const [ov, setOv] = useState<{ ret?: string; monthly?: string }>({});
  const retStr = ov.ret ?? String(+(seed.expectedReturn * 100).toFixed(2));
  const monthlyStr = ov.monthly ?? String(Math.round(seed.monthlyContributionCents / 100));
  const ret = Math.max(0, Number(retStr) || 0) / 100;
  const monthlyCents = Math.max(0, Math.round((Number(monthlyStr) || 0) * 100));
  const years = defaultYears(seed.goalDate, now);
  const set = (patch: { ret?: string; monthly?: string }) => setOv((o) => ({ ...o, ...patch }));

  const startYear = Number(now.slice(0, 4));
  const data = useMemo(
    () =>
      projectBalance({ startCents: seed.balanceCents, monthlyContributionCents: monthlyCents, annualReturn: ret, months: years * 12 })
        .filter((p) => p.month % 12 === 0)
        .map((p) => ({ year: startYear + p.month / 12, balance: p.balanceCents / 100, contributed: (seed.balanceCents + p.contributedCents) / 100 })),
    [seed.balanceCents, monthlyCents, ret, years, startYear],
  );
  const final = data.at(-1)!;

  return (
    <Card title="Projection">
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <Field label="Account">
          <Select value={seed.id} onChange={(e) => onSelect(Number(e.target.value))}>
            {seeds.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Expected growth per year (%)">
          <Input type="number" step="0.1" min="0" value={retStr} onChange={(e) => set({ ret: e.target.value })} />
        </Field>
        <Field label="Monthly contribution ($)" hint="For a 401(k) this includes employer match.">
          <Input type="number" step="50" min="0" value={monthlyStr} onChange={(e) => set({ monthly: e.target.value })} />
        </Field>
      </div>
      <p className="mb-2 text-sm text-slate-600 dark:text-slate-300">
        In {years} years ({startYear + years}): <strong className="tabular-nums">about {roughMoney(final.balance * 100)}</strong>, of which about{" "}
        {roughMoney(final.contributed * 100)} is money you put in and the rest is growth. What-if only; nothing is saved.
      </p>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400" aria-label="Chart legend">
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-0.5 w-5 bg-(--chart-main)" /> Projected balance</li>
        <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block h-0.5 w-5 bg-(--chart-muted)" /> Money you put in</li>
        {seed.goalCents ? <li className="flex items-center gap-1.5"><span aria-hidden className="inline-block w-5 border-t-2 border-dashed border-amber-600" /> Goal</li> : null}
      </ul>
      <div
        className="h-72 w-full"
        role="img"
        aria-label={`Line chart for ${seed.name}: projected balance grows from ${formatMoney(seed.balanceCents)} today to about ${roughMoney(final.balance * 100)} in ${years} years, of which about ${roughMoney(final.contributed * 100)} is money you put in${seed.goalCents ? `. Goal: ${formatMoney(seed.goalCents)}` : ""}.`}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
            <XAxis dataKey="year" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v: number) => roughMoney(v * 100)} />
            <Tooltip formatter={(v, name) => [`about ${roughMoney(Number(v) * 100)}`, name === "balance" ? "Projected balance" : "Money you put in"]} />
            {seed.goalCents ? <ReferenceLine y={seed.goalCents / 100} stroke="var(--color-amber-600)" strokeDasharray="4 4" label={{ value: "Goal", fontSize: 11, fill: "var(--color-amber-600)" }} /> : null}
            <Line type="monotone" dataKey="contributed" stroke="var(--chart-muted)" strokeWidth={2} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="balance" stroke="var(--chart-main)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}
