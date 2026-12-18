import { useId, type ComponentProps, type ReactNode } from "react";
import { FieldError } from "./field-error";
import { Input, Select } from "./ui";

/** A labelled control. If its value stops the form from saving, the reason shows under it (see field-error). */
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div data-field={id} className="flex flex-col gap-1 text-sm">
      <label className="flex flex-col gap-1">
        <span className="font-medium text-slate-800 dark:text-slate-200">{label}</span>
        {children}
        {hint && <span className="text-sm text-slate-600 dark:text-slate-400">{hint}</span>}
      </label>
      <FieldError id={id} />
    </div>
  );
}

export function MoneyField({ label, hint, ...props }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-2.5 flex items-center text-base text-slate-500 dark:text-slate-400">$</span>
        <Input inputMode="decimal" placeholder="0.00" {...props} className="w-full pl-6" />
      </div>
    </Field>
  );
}

export function PctField({ label, hint, ...props }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <Input type="number" step="0.01" min="0" inputMode="decimal" {...props} className="w-full pr-7" />
        <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-base text-slate-500 dark:text-slate-400">%</span>
      </div>
    </Field>
  );
}

export function TextField({ label, hint, ...props }: { label: string; hint?: string } & ComponentProps<"input">) {
  return (
    <Field label={label} hint={hint}>
      <Input {...props} className="w-full" />
    </Field>
  );
}

export function SelectField({
  label,
  hint,
  options,
  ...props
}: { label: string; hint?: string; options: (readonly [string, string])[] } & ComponentProps<"select">) {
  return (
    <Field label={label} hint={hint}>
      <Select {...props} className="w-full">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </Select>
    </Field>
  );
}

/** How often you're paid. */
export const PAY_FREQUENCY_OPTIONS = [
  ["weekly", "Weekly"],
  ["biweekly", "Every 2 weeks"],
  ["semimonthly", "Twice a month"],
  ["monthly", "Monthly"],
] as const;

/** How often a bill or subscription recurs. */
export const FREQUENCY_OPTIONS = [
  ["weekly", "Weekly"],
  ["biweekly", "Every 2 weeks"],
  ["semimonthly", "Twice a month"],
  ["monthly", "Monthly"],
  ["quarterly", "Quarterly"],
  ["semiannual", "Every 6 months"],
  ["annual", "Yearly"],
] as const;

/** Months of the year as dropdown options: ["1", "January"] … ["12", "December"]. */
export const MONTH_OPTIONS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].map(
  (m, i) => [String(i + 1), m] as const,
);
