"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Button, Card, Empty } from "@/components/ui";
import type { RatePoint } from "@/fx/types";
import { formatDate } from "@/core/dates";
import { formatRate, lastDays, TREND_CURRENCIES, trendSummary } from "./helpers";

export type Histories = Record<string, RatePoint[]>;

export function TrendChart({ histories }: { histories: Histories }) {
  const [days, setDays] = useState<30 | 90>(30);
  const [cur, setCur] = useState<string>(TREND_CURRENCIES[0]);
  const data = lastDays(histories[cur] ?? [], days);
  const summary = trendSummary(data, cur, days);

  return (
    <Card
      title={`USD → ${cur} trend`}
      actions={
        <div className="flex flex-wrap gap-1">
          {TREND_CURRENCIES.map((c) => (
            <Button key={c} type="button" variant={c === cur ? "primary" : "ghost"} aria-pressed={c === cur} onClick={() => setCur(c)}>{c}</Button>
          ))}
          <span className="mx-1 self-stretch border-l border-slate-200 dark:border-slate-700" />
          {([30, 90] as const).map((d) => (
            <Button key={d} type="button" variant={d === days ? "primary" : "ghost"} aria-pressed={d === days} onClick={() => setDays(d)}>{d} days</Button>
          ))}
        </div>
      }
    >
      {data.length < 2 ? (
        <Empty>No rate history available for {cur} right now.</Empty>
      ) : (
        <figure>
          {/* The caption below says the same in words; the chart itself is hidden from screen readers. */}
          <div className="h-64 w-full" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#94a3b833" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={32} tickFormatter={(d: string) => formatDate(d, { year: false })} />
                <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11 }} width={48} tickFormatter={(v: number) => v.toFixed(3)} />
                <Tooltip labelFormatter={(d) => formatDate(String(d))} formatter={(v) => [formatRate(Number(v)), `${cur} per USD`]} />
                <Line type="monotone" dataKey="rate" stroke="var(--chart-main)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <figcaption className="mt-2 text-sm text-slate-600 dark:text-slate-400" aria-live="polite">
            {summary}
          </figcaption>
        </figure>
      )}
    </Card>
  );
}
