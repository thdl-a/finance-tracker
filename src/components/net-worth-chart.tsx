"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/core/money";
import { formatMonth } from "@/core/dates";

export interface NetWorthPoint {
  date: string;
  netWorthCents: number;
  debtCents: number;
}

export function NetWorthChart({ data }: { data: NetWorthPoint[] }) {
  const rows = data.map((p) => ({
    month: p.date.slice(0, 7),
    netWorth: p.netWorthCents / 100,
    debt: p.debtCents / 100,
  }));
  const first = data[0];
  const last = data[data.length - 1];
  const summary =
    first && last
      ? `Net worth from ${formatMonth(first.date.slice(0, 7))} ${formatMoney(first.netWorthCents)} to ${formatMonth(last.date.slice(0, 7))} ${formatMoney(last.netWorthCents)}. Total debt now ${formatMoney(last.debtCents)}.`
      : "Net worth over time";
  return (
    <>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-400">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-5 bg-blue-600" />
          Net worth
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-0.5 w-5 bg-slate-400" />
          Total debt
        </li>
      </ul>
      <div className="h-56 w-full" role="img" aria-label={summary}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} minTickGap={24} />
            <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v: number) => formatMoney(v * 100, "USD", { compact: true })} />
            <Tooltip formatter={(v, name) => [formatMoney(Math.round(Number(v) * 100)), name === "netWorth" ? "Net worth" : "Total debt"]} />
            <Line type="monotone" dataKey="debt" stroke="var(--chart-muted)" strokeOpacity={0.6} strokeWidth={1.5} dot={false} isAnimationActive={false} />
            <Line type="monotone" dataKey="netWorth" stroke="var(--chart-main)" strokeWidth={2} dot={rows.length < 6} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </>
  );
}
