"use client";

import { useId, useState } from "react";
import { splitPaycheck, type DepositPlan } from "@/core/deposits";
import { formatMoney, toCents } from "@/core/money";
import { FOCUS_RING } from "./button-styles";
import { Field } from "./field";
import { cx, Input, Select } from "./ui";

type Account = { id: number; name: string; savings: boolean };
type Row = { account: string; by: "amount" | "pct"; value: string };

/**
 * Where a paycheck is deposited: a main account, plus up to two more that each get a dollar amount or a
 * percentage of take-home pay. The main account gets the rest. `values` are the form values
 * (setup-form-values); `netCents`, when known, shows what each account gets.
 */
export function DepositFields({ accounts, values, netCents }: { accounts: Account[]; values: Record<string, string>; netCents?: number | null }) {
  const [main, setMain] = useState(values.depositAccountId ?? "");
  const [rows, setRows] = useState<Row[]>([2, 3].map((n) => ({ account: values[`deposit${n}Account`] ?? "", by: values[`deposit${n}By`] === "pct" ? "pct" : "amount", value: values[`deposit${n}Value`] ?? "" })));
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const used = (r: Row) => r.account !== "" || r.value !== "";
  // The third row appears once the second is in use (or already holds something).
  const shown = used(rows[1]) || used(rows[0]) ? 2 : 1;
  const [splitOpen, setSplitOpen] = useState(rows.some(used));
  const options = (except: string[]) => [["", "Pick an account"] as const, ...accounts.filter((a) => !except.includes(String(a.id))).map((a) => [String(a.id), a.name] as const)];

  return (
    <div className="grid gap-3">
      <Field label="Deposited into" hint={splitOpen ? "The main account: it gets whatever isn't split off below" : "The account your paycheck goes into"}>
        <Select name="depositAccountId" value={main} onChange={(e) => setMain(e.target.value)} className="w-full">
          {[["", "—"] as const, ...accounts.map((a) => [String(a.id), a.name] as const)].map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </Field>

      {!splitOpen ? (
        <button
          type="button"
          onClick={() => setSplitOpen(true)}
          disabled={accounts.length < 2}
          className={cx("justify-self-start text-sm font-medium text-blue-700 underline underline-offset-2 disabled:text-slate-500 disabled:no-underline dark:text-blue-300", FOCUS_RING)}
        >
          {accounts.length < 2 ? "Split between accounts (add a second account in step 1 first)" : "Split it between accounts"}
        </button>
      ) : (
        <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
          <legend className="px-1 text-sm font-medium">Also deposited into</legend>
          <p className="-mt-1 text-sm text-slate-600 dark:text-slate-400">Up to 2 more accounts, by a dollar amount or a percentage of take-home pay, as set with your payroll.</p>
          {rows.slice(0, shown).map((r, i) => (
            <SplitRow
              key={i}
              n={(i + 2) as 2 | 3}
              row={r}
              options={options([main, ...rows.filter((_, j) => j !== i).map((x) => x.account)].filter(Boolean))}
              onChange={(patch) => set(i, patch)}
            />
          ))}
          <Preview accounts={accounts} main={main} rows={rows.slice(0, shown)} netCents={netCents} />
          <button
            type="button"
            onClick={() => {
              setRows((r) => r.map((x) => ({ ...x, account: "", value: "" })));
              setSplitOpen(false);
            }}
            className={cx("justify-self-start text-sm text-slate-600 underline underline-offset-2 dark:text-slate-400", FOCUS_RING)}
          >
            Don&apos;t split: all of it goes to the main account
          </button>
        </fieldset>
      )}
      {/* Rows not shown send nothing, which saves them as empty. */}
    </div>
  );
}

function SplitRow({ n, row, options, onChange }: { n: 2 | 3; row: Row; options: (readonly [string, string])[]; onChange: (patch: Partial<Row>) => void }) {
  const id = useId();
  const which = n === 2 ? "Second" : "Third";
  return (
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_9rem] sm:items-start">
      <Field label={`${which} account`}>
        <Select name={`deposit${n}Account`} value={row.account} onChange={(e) => onChange({ account: e.target.value })} className="w-full">
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </Field>
      <fieldset className="grid gap-1">
        <legend className="mb-1 text-sm font-medium">
          By<span className="sr-only"> dollars or percent, for the {which.toLowerCase()} account</span>
        </legend>
        <div className="inline-flex rounded-lg border border-slate-300 p-0.5 dark:border-slate-600">
          {(["amount", "pct"] as const).map((by) => (
            <label key={by} className={cx("cursor-pointer rounded-md px-3 py-1.5 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-600", row.by === by ? "bg-blue-600 text-white" : "text-slate-700 dark:text-slate-300")}>
              <input type="radio" name={`deposit${n}By`} value={by} checked={row.by === by} onChange={() => onChange({ by })} className="sr-only" />
              {by === "amount" ? "Dollars" : "Percent"}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-1">
        <label htmlFor={id} className="text-sm font-medium">
          {row.by === "amount" ? "Amount" : "Percent"}
          <span className="sr-only"> to the {which.toLowerCase()} account</span>
        </label>
        <div className="relative">
          {row.by === "amount" && <span className="pointer-events-none absolute left-2.5 top-2 text-base text-slate-500 dark:text-slate-400">$</span>}
          <Input
            id={id}
            name={`deposit${n}Value`}
            inputMode="decimal"
            placeholder={row.by === "amount" ? "0.00" : "10"}
            value={row.value}
            onChange={(e) => onChange({ value: e.target.value })}
            className={cx("w-full", row.by === "amount" ? "pl-6" : "pr-7")}
          />
          {row.by === "pct" && <span className="pointer-events-none absolute right-2.5 top-2 text-base text-slate-500 dark:text-slate-400">%</span>}
        </div>
      </div>
    </div>
  );
}

/** "Ally Savings gets $293.19. TD Checking gets the rest: $2,638.66." for the take-home pay on file. */
function Preview({ accounts, main, rows, netCents }: { accounts: Account[]; main: string; rows: Row[]; netCents?: number | null }) {
  if (!netCents || netCents <= 0) return null;
  const name = (id: string) => accounts.find((a) => String(a.id) === id);
  const splits: DepositPlan["splits"] = [];
  for (const r of rows) {
    const a = name(r.account);
    const n = Number(r.value.replace(/[$,%\s]/g, ""));
    if (!a || r.value.trim() === "" || !Number.isFinite(n) || n <= 0) continue;
    let amountCents: number | null = null;
    try {
      amountCents = r.by === "amount" ? toCents(r.value) : null;
    } catch {
      continue;
    }
    splits.push({ name: a.name, toSavings: a.savings, amountCents, pct: r.by === "pct" ? n / 100 : null });
  }
  const m = name(main);
  if (!m || splits.length === 0) return null;
  const parts = splitPaycheck(netCents, { main: { name: m.name, toSavings: m.savings }, splits });
  const [rest, ...others] = parts;
  return (
    <p className="text-sm text-slate-700 dark:text-slate-300" aria-live="polite">
      From {formatMoney(netCents)} take-home: {others.map((p) => `${p.name} gets ${formatMoney(p.amountCents)}`).join(", ")}, and {rest.name} gets the rest,{" "}
      <strong className={rest.amountCents <= 0 ? "text-rose-700 dark:text-rose-300" : undefined}>{formatMoney(rest.amountCents)}</strong>.
    </p>
  );
}
