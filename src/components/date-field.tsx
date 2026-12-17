"use client";

import { useEffect, useId, useRef, useState } from "react";
import { FieldError } from "./field-error";
import { Select } from "./ui";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const daysIn = (y: number, m: number) => new Date(Date.UTC(y || 2000, m, 0)).getUTCDate();

/**
 * A date picked with month / day / year dropdowns, so dates years away (promo end, purchase date)
 * don't need the browser's calendar. Submits `name` as YYYY-MM-DD, or empty until all three are set.
 */
export function DateField({
  label,
  name,
  hint,
  required,
  defaultValue,
  fromYear,
  toYear,
}: {
  label: string;
  name: string;
  hint?: string;
  required?: boolean;
  defaultValue?: string | null;
  /** Year range in the dropdown; defaults to 10 years back through 10 ahead. */
  fromYear?: number;
  toYear?: number;
}) {
  const [y0, m0, d0] = (defaultValue ?? "").split("-").map(Number);
  const [year, setYear] = useState(y0 || 0);
  const [month, setMonth] = useState(m0 || 0);
  const [day, setDay] = useState(d0 || 0);
  const id = useId();
  const now = new Date().getFullYear();
  const years: number[] = [];
  for (let y = toYear ?? now + 10; y >= (fromYear ?? now - 10); y--) years.push(y);
  const maxDay = daysIn(year, month || 1);
  const d = Math.min(day, maxDay);
  const value = year && month && d ? `${year}-${pad(month)}-${pad(d)}` : "";
  const cls = "min-w-0 flex-1";
  // A date with only one or two parts picked would otherwise be dropped without a word.
  const partial = !value && (year || month || d) ? true : false;
  const missing = !month ? "month" : !d ? "day" : "year";
  const monthRef = useRef<HTMLSelectElement>(null);
  const dayRef = useRef<HTMLSelectElement>(null);
  const yearRef = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    const refs = { month: monthRef, day: dayRef, year: yearRef };
    for (const r of Object.values(refs)) r.current?.setCustomValidity("");
    if (partial) refs[missing].current?.setCustomValidity(`Pick the ${missing} too, or clear the date.`);
  });

  return (
    <div data-field={id} className="flex flex-col gap-1 text-sm" role="group" aria-labelledby={id}>
      <span id={id} className="font-medium text-slate-800 dark:text-slate-200">
        {label}
      </span>
      <div className="flex gap-1">
        <Select ref={monthRef} aria-invalid={partial && missing === "month"} aria-label={`${label} month`} value={month || ""} required={required} onChange={(e) => setMonth(Number(e.target.value))} className={cls}>
          <option value="">Month</option>
          {MONTHS.map((m, i) => (
            <option key={m} value={i + 1}>
              {m}
            </option>
          ))}
        </Select>
        <Select ref={dayRef} aria-invalid={partial && missing === "day"} aria-label={`${label} day`} value={d || ""} required={required} onChange={(e) => setDay(Number(e.target.value))} className={cls}>
          <option value="">Day</option>
          {Array.from({ length: maxDay }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </Select>
        <Select ref={yearRef} aria-invalid={partial && missing === "year"} aria-label={`${label} year`} value={year || ""} required={required} onChange={(e) => setYear(Number(e.target.value))} className={cls}>
          <option value="">Year</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
      </div>
      <input type="hidden" name={name} value={value} />
      {partial ? <span className="text-sm text-rose-700 dark:text-rose-400">Pick the {missing} too, or set all three back to blank.</span> : <FieldError id={id} />}
      {hint && <span className="text-sm text-slate-600 dark:text-slate-400">{hint}</span>}
    </div>
  );
}
