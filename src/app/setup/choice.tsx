"use client";

import { useId, useState, type ReactNode } from "react";
import { cx } from "@/components/ui";

/**
 * "Pick one, then fill in one short form." The forms themselves are rendered on the server and
 * passed in; this only remembers which one is showing.
 */
export function Choice({
  legend,
  options,
  defaultValue,
}: {
  legend: string;
  options: { value: string; label: string; content: ReactNode }[];
  defaultValue?: string;
}) {
  const [value, setValue] = useState(defaultValue ?? "");
  const name = useId();
  const chosen = options.find((o) => o.value === value);
  return (
    <div className="grid gap-4">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-800 dark:text-slate-200">{legend}</legend>
        <div className="flex flex-wrap gap-2">
          {options.map((o) => (
            <label key={o.value} className="cursor-pointer">
              <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => setValue(o.value)} className="peer sr-only" />
              <span
                className={cx(
                  "inline-flex min-w-28 items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition",
                  "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-600",
                  value === o.value
                    ? "border-blue-600 bg-blue-600 text-white dark:border-blue-500 dark:bg-blue-500"
                    : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800",
                )}
              >
                {o.label}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {chosen?.content}
    </div>
  );
}
