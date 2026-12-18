import { formatDate } from "@/core/dates";

type Validity = Partial<Pick<ValidityState, "valueMissing" | "badInput" | "rangeUnderflow" | "rangeOverflow" | "customError">>;

/** What's wrong with a form control, in plain words. Anything unusual keeps the browser's own message. */
export function fieldProblem(v: Validity, c: { tag: "input" | "select"; type?: string; min?: string | null; max?: string | null; native?: string }): string {
  const date = c.type === "date";
  const show = (value: string) => (date ? formatDate(value) : value);
  if (v.customError && c.native) return c.native;
  if (v.badInput) return date ? "Enter the full date." : "Enter a number.";
  if (v.valueMissing) {
    if (c.tag === "select" || c.type === "radio") return "Pick one.";
    if (c.type === "checkbox") return "Tick this box to go on.";
    if (date) return "Pick a date.";
    return "Fill this in.";
  }
  if (v.rangeUnderflow && c.min) return date ? `Pick ${show(c.min)} or later.` : `Enter ${c.min} or more.`;
  if (v.rangeOverflow && c.max) return date ? `Pick ${show(c.max)} or earlier.` : `Enter ${c.max} or less.`;
  return c.native || "Check this value.";
}
