"use client";

import { useState } from "react";
import { formatMoney } from "@/core/money";
import type { Currency, UsdRates } from "@/core/fx";
import { Button, Card, Input, Select } from "@/components/ui";
import { buildRateTable, CURRENCIES, convertAmount, formatRate } from "./helpers";

export function Converter({ rates }: { rates: UsdRates }) {
  const [amount, setAmount] = useState("100");
  const [from, setFrom] = useState<Currency>("USD");
  const [to, setTo] = useState<Currency>("CAD");
  const result = convertAmount(amount, from, to, rates);
  const table = buildRateTable(rates);

  return (
    <div className="grid gap-6">
      <Card title="Convert">
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-xs text-slate-500 dark:text-slate-400">
            Amount
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="w-40 tabular-nums" />
          </label>
          <label className="grid gap-1 text-xs text-slate-500 dark:text-slate-400">
            From
            <Select value={from} onChange={(e) => setFrom(e.target.value as Currency)}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </label>
          <Button
            type="button"
            variant="secondary"
            aria-label="Swap currencies"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
          >
            ⇄
          </Button>
          <label className="grid gap-1 text-xs text-slate-500 dark:text-slate-400">
            To
            <Select value={to} onChange={(e) => setTo(e.target.value as Currency)}>
              {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
            </Select>
          </label>
        </div>
        <div className="mt-5" aria-live="polite">
          {result ? (
            <>
              <p className="text-3xl font-semibold tabular-nums">{formatMoney(result.cents, to)}</p>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                1 {from} = {formatRate(result.rate)} {to}
              </p>
            </>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">Enter a valid amount to convert.</p>
          )}
        </div>
      </Card>

      <Card title="All rates">
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-xs uppercase text-slate-500 dark:text-slate-400">
                <th className="py-1 pr-4 font-medium">1</th>
                {table.header.map((c) => <th key={c} className="px-3 py-1 text-right font-medium">{c}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {table.rows.map((r) => (
                <tr key={r.from}>
                  <th className="py-1.5 pr-4 text-left font-medium">{r.from}</th>
                  {r.cells.map((v, i) => (
                    <td key={i} className="px-3 py-1.5 text-right">{v === null ? <span className="text-slate-500 dark:text-slate-400">–</span> : formatRate(v)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
