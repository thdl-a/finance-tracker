"use client";

import { useState } from "react";
import type { ColumnMapping, DateFormat } from "@/importers";
import type { InspectionDto } from "@/app/actions/import";
import { Button, Select } from "@/components/ui";

type AmountKind = "single" | "debitCredit" | "typeColumn";

interface FormState {
  dateColumn: string;
  dateFormat: DateFormat;
  descriptionColumn: string;
  categoryColumn: string;
  amountKind: AmountKind;
  amountColumn: string;
  invert: boolean;
  debitColumn: string;
  creditColumn: string;
  typeColumn: string;
  outValues: string;
  inValues: string;
}

function initial(inspection: InspectionDto): FormState {
  const s = inspection.suggestedMapping;
  const a = s?.amount;
  return {
    dateColumn: s?.dateColumn ?? "",
    dateFormat: s?.dateFormat ?? "auto",
    descriptionColumn: s?.descriptionColumn ?? "",
    categoryColumn: s?.categoryColumn ?? "",
    amountKind: a?.kind ?? "single",
    amountColumn: a?.kind === "single" ? a.column : a?.kind === "typeColumn" ? a.amountColumn : "",
    invert: a?.kind === "single" ? Boolean(a.invert) : false,
    debitColumn: a?.kind === "debitCredit" ? a.debitColumn : "",
    creditColumn: a?.kind === "debitCredit" ? a.creditColumn : "",
    typeColumn: a?.kind === "typeColumn" ? a.typeColumn : "",
    outValues: a?.kind === "typeColumn" ? a.outValues.join(", ") : "",
    inValues: a?.kind === "typeColumn" ? a.inValues.join(", ") : "",
  };
}

const list = (s: string) => s.split(",").map((v) => v.trim()).filter(Boolean);

function toMapping(f: FormState, hasHeader: boolean): { mapping?: ColumnMapping; error?: string } {
  if (!f.dateColumn) return { error: "Choose the date column." };
  if (!f.descriptionColumn) return { error: "Choose the description column." };
  let amount: ColumnMapping["amount"];
  if (f.amountKind === "single") {
    if (!f.amountColumn) return { error: "Choose the amount column." };
    amount = { kind: "single", column: f.amountColumn, invert: f.invert };
  } else if (f.amountKind === "debitCredit") {
    if (!f.debitColumn || !f.creditColumn) return { error: "Choose both the money out and money in columns." };
    amount = { kind: "debitCredit", debitColumn: f.debitColumn, creditColumn: f.creditColumn };
  } else {
    if (!f.amountColumn || !f.typeColumn) return { error: "Choose the amount and type columns." };
    const out = list(f.outValues);
    const inn = list(f.inValues);
    if (out.length === 0 || inn.length === 0) return { error: "List which type values mean money out and which mean money in." };
    amount = { kind: "typeColumn", amountColumn: f.amountColumn, typeColumn: f.typeColumn, outValues: out, inValues: inn };
  }
  return {
    mapping: {
      dateColumn: f.dateColumn,
      dateFormat: f.dateFormat,
      descriptionColumn: f.descriptionColumn,
      ...(f.categoryColumn ? { categoryColumn: f.categoryColumn } : {}),
      amount,
      hasHeader,
    },
  };
}

function ColumnSelect({
  options,
  value,
  onChange,
  optional,
}: {
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  optional?: boolean;
}) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{optional ? "None" : "Choose…"}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

export function MappingForm({
  inspection,
  busy,
  problem,
  onApply,
}: {
  inspection: InspectionDto;
  busy: boolean;
  problem?: string;
  onApply: (mapping: ColumnMapping) => void;
}) {
  const [f, setF] = useState<FormState>(() => initial(inspection));
  const [error, setError] = useState<string>();
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((prev) => ({ ...prev, [k]: v }));

  // Headerless files are addressed by position ("#1"); otherwise by header name.
  const options = inspection.headers.map((h, i) => ({ value: inspection.hasHeader ? h : `#${i + 1}`, label: h }));
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const { mapping, error } = toMapping(f, inspection.hasHeader);
        setError(error);
        if (mapping) onApply(mapping);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Date column">
          <ColumnSelect options={options} value={f.dateColumn} onChange={(v) => set("dateColumn", v)} />
        </Field>
        <Field label="Date format" hint="Only matters for ambiguous dates like 03/04/2026.">
          <Select value={f.dateFormat} onChange={(e) => set("dateFormat", e.target.value as DateFormat)}>
            <option value="auto">Auto (month first)</option>
            <option value="MDY">Month / day / year</option>
            <option value="DMY">Day / month / year</option>
            <option value="YMD">Year / month / day</option>
          </Select>
        </Field>
        <Field label="Description column">
          <ColumnSelect options={options} value={f.descriptionColumn} onChange={(v) => set("descriptionColumn", v)} />
        </Field>
        <Field label="Category column (optional)" hint="Kept as your bank's category; spending categories default to Everything else.">
          <ColumnSelect options={options} optional value={f.categoryColumn} onChange={(v) => set("categoryColumn", v)} />
        </Field>
      </div>

      <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 dark:border-slate-800">
        <legend className="px-1 text-sm font-medium">How are amounts stored?</legend>
        <Select value={f.amountKind} onChange={(e) => set("amountKind", e.target.value as AmountKind)} className="max-w-md">
          <option value="single">One Amount column</option>
          <option value="debitCredit">Separate &lsquo;money out&rsquo; and &lsquo;money in&rsquo; columns</option>
          <option value="typeColumn">Amount plus a type column (e.g. Debit/Credit)</option>
        </Select>

        {f.amountKind === "single" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount column">
              <ColumnSelect options={options} value={f.amountColumn} onChange={(v) => set("amountColumn", v)} />
            </Field>
            <label className="flex items-start gap-2 text-sm sm:mt-6">
              <input type="checkbox" checked={f.invert} onChange={(e) => set("invert", e.target.checked)} className="mt-1" />
              <span>
                Purchases show as negative numbers
                <span className="block text-xs text-slate-500 dark:text-slate-400">Tick this if spending appears as a minus amount, like -4.50 (typical for bank accounts).</span>
              </span>
            </label>
          </div>
        )}

        {f.amountKind === "debitCredit" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Money out column (debit)">
              <ColumnSelect options={options} value={f.debitColumn} onChange={(v) => set("debitColumn", v)} />
            </Field>
            <Field label="Money in column (credit)">
              <ColumnSelect options={options} value={f.creditColumn} onChange={(v) => set("creditColumn", v)} />
            </Field>
          </div>
        )}

        {f.amountKind === "typeColumn" && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Amount column">
              <ColumnSelect options={options} value={f.amountColumn} onChange={(v) => set("amountColumn", v)} />
            </Field>
            <Field label="Type column">
              <ColumnSelect options={options} value={f.typeColumn} onChange={(v) => set("typeColumn", v)} />
            </Field>
            <Field label="Values meaning money out" hint="Comma separated, e.g. Debit, Sale">
              <input
                value={f.outValues}
                onChange={(e) => set("outValues", e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </Field>
            <Field label="Values meaning money in" hint="Comma separated, e.g. Credit, Payment">
              <input
                value={f.inValues}
                onChange={(e) => set("inValues", e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </Field>
          </div>
        )}
      </fieldset>

      {(error || problem) && <p className="text-sm text-rose-600">{error ?? problem}</p>}
      <div>
        <Button disabled={busy}>{busy ? "Reading…" : "Show preview"}</Button>
      </div>
    </form>
  );
}
