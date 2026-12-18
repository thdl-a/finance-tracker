import { useId } from "react";
import { FieldError } from "./field-error";
import { cx } from "./ui";

/**
 * A short choice as one-tap chips (radio buttons): every option visible, bigger targets than a
 * dropdown. Submits `name` like a select would.
 */
export function ChipField({
  label,
  name,
  options,
  defaultValue,
  required,
  hint,
}: {
  label: string;
  name: string;
  options: (readonly [string, string])[];
  defaultValue?: string;
  required?: boolean;
  hint?: string;
}) {
  const id = useId();
  return (
    <fieldset data-field={id} className="grid gap-2">
      <legend className="mb-1 text-sm font-medium text-slate-800 dark:text-slate-200">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([value, text]) => (
          <label key={value} className="cursor-pointer">
            <input type="radio" name={name} value={value} defaultChecked={defaultValue === value} required={required} className="peer sr-only" />
            <span
              className={cx(
                "inline-flex min-h-10 items-center rounded-lg border px-3.5 py-2 text-sm font-medium transition",
                "border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800",
                "peer-checked:border-blue-600 peer-checked:bg-blue-600 peer-checked:text-white dark:peer-checked:border-blue-500 dark:peer-checked:bg-blue-500",
                "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-600",
                "peer-disabled:cursor-not-allowed peer-disabled:opacity-60",
              )}
            >
              {text}
            </span>
          </label>
        ))}
      </div>
      {hint && <p className="text-sm text-slate-600 dark:text-slate-400">{hint}</p>}
      <FieldError id={id} />
    </fieldset>
  );
}
