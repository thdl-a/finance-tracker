/** The Dashboard's balance strip: checking, savings and card debt, each with how fresh it is. */
import { addDays, formatDate, type ISODate } from "./dates";

export interface StripAccount {
  type: string;
  balanceCents: number;
  asOf: ISODate | null;
  balanceFrom: "bank" | "payment" | "entered" | null;
}

export interface StripItem {
  key: "checking" | "savings" | "cards";
  label: string;
  /** Cards: total owed (positive). */
  cents: number;
  accounts: number;
  /** "From your bank today", "Updated Dec 3", "Not entered yet". */
  freshness: string;
  /** The oldest balance in the group is over a week old (or missing). */
  stale: boolean;
}

const GROUPS: { key: StripItem["key"]; label: string; types: string[] }[] = [
  { key: "checking", label: "Checking", types: ["checking"] },
  { key: "savings", label: "Savings", types: ["savings", "hysa"] },
  { key: "cards", label: "Cards owed", types: ["credit_card"] },
];

/** Balances older than this are flagged. */
export const STALE_DAYS = 7;

function when(d: ISODate, today: ISODate): string {
  if (d >= today) return "today";
  if (d === addDays(today, -1)) return "yesterday";
  return formatDate(d, { year: d.slice(0, 4) !== today.slice(0, 4) });
}

export function balanceStrip(accounts: StripAccount[], today: ISODate): StripItem[] {
  const out: StripItem[] = [];
  for (const g of GROUPS) {
    const group = accounts.filter((a) => g.types.includes(a.type));
    if (group.length === 0) continue;
    const cents = group.reduce((sum, a) => sum + a.balanceCents, 0);
    const dated = group.filter((a): a is StripAccount & { asOf: ISODate } => a.asOf != null);
    let freshness: string;
    let stale: boolean;
    if (dated.length === 0) {
      freshness = "Not entered yet";
      stale = true;
    } else {
      // The group is only as fresh as its oldest balance.
      const oldest = dated.reduce((min, a) => (a.asOf < min ? a.asOf : min), dated[0].asOf);
      const allBank = group.every((a) => a.balanceFrom === "bank");
      freshness = `${allBank ? "From your bank" : "Updated"} ${when(oldest, today)}`;
      if (dated.length < group.length) freshness += `; ${group.length - dated.length} not entered`;
      stale = dated.length < group.length || oldest < addDays(today, -STALE_DAYS);
    }
    out.push({ key: g.key, label: g.label, cents, accounts: group.length, freshness, stale });
  }
  return out;
}
