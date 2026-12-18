/** The Bills page's groups: by when each bill is next due, or by what kind of thing it is. */
import { CATEGORIES } from "./categories";
import { addDays, monthlyEquivalent, type Frequency, type ISODate } from "./dates";

export type BillGrouping = "date" | "type";

export interface BillLine {
  id: number;
  name: string;
  amountCents: number | null;
  frequency: Frequency;
  category: string;
  /** The next charge still to pay; null when it has no date. */
  dueOn: ISODate | null;
  /** Already paid toward that charge; comes off the by-date totals. */
  paidCents?: number;
}

export interface BillGroup<T> {
  key: string;
  label: string;
  /** By date: what those charges add up to. By type: what they cost a month. */
  totalCents: number;
  perMonth: boolean;
  items: T[];
}

const DATE_GROUPS = [
  ["week", "Due in the next 7 days"],
  ["month", "Later this month"],
  ["later", "After this month"],
  ["none", "No date yet"],
] as const;

function dateGroup(dueOn: ISODate | null, today: ISODate) {
  if (!dueOn) return "none";
  if (dueOn <= addDays(today, 7)) return "week";
  return dueOn.slice(0, 7) === today.slice(0, 7) ? "month" : "later";
}

export function billGroups<T extends BillLine>(bills: T[], by: BillGrouping, today: ISODate): BillGroup<T>[] {
  if (by === "date") {
    const sorted = [...bills].sort((a, b) => (a.dueOn ?? "9999").localeCompare(b.dueOn ?? "9999") || a.name.localeCompare(b.name));
    return DATE_GROUPS.map(([key, label]) => {
      const items = sorted.filter((b) => dateGroup(b.dueOn, today) === key);
      return { key, label, items, perMonth: false, totalCents: items.reduce((s, b) => s + Math.max(0, (b.amountCents ?? 0) - (b.paidCents ?? 0)), 0) };
    }).filter((g) => g.items.length > 0);
  }
  const labels: Record<string, string> = CATEGORIES;
  const monthly = (b: T) => (b.amountCents == null ? 0 : monthlyEquivalent(b.amountCents, b.frequency));
  const keys = [...new Set(bills.map((b) => (labels[b.category] ? b.category : "other")))];
  return keys
    .map((key) => {
      const items = bills.filter((b) => (labels[b.category] ? b.category : "other") === key).sort((a, b) => monthly(b) - monthly(a) || a.name.localeCompare(b.name));
      return { key, label: labels[key] ?? "Other", items, perMonth: true, totalCents: items.reduce((s, b) => s + monthly(b), 0) };
    })
    .sort((a, b) => b.totalCents - a.totalCents || a.label.localeCompare(b.label));
}
