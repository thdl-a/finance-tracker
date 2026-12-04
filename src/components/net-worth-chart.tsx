"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatMoney } from "@/core/money";

export interface NetWorthPoint {
  date: string;
  netWorthCents: number;
  debtCents: number;
}

export function NetWorthChart({ data }: { data: NetWorthPoint[] }) {
  const rows = data.map((p) => ({ month: p.date.slice(0, 7), netWorth: p.netWorthCents / 100, debt: p.debtCents / 100 }));
  return (
    <div className="h-56 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
          <XAxis dataKey="month" tick={{ fontSize: 11 }} minTickGap={24} />
          <YAxis tick={{ fontSize: 11 }} width={64} tickFormatter={(v: number) => formatMoney(v * 100, "USD", { compact: true })} />
          <Tooltip formatter={(v, name) => [formatMoney(Math.round(Number(v) * 100)), name === "netWorth" ? "Net worth" : "Total debt"]} />
          <Line type="monotone" dataKey="debt" stroke="#94a3b8" strokeOpacity={0.6} strokeWidth={1.5} dot={false} isAnimationActive={false} />
          <Line type="monotone" dataKey="netWorth" stroke="#2563eb" strokeWidth={2} dot={rows.length < 6} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
