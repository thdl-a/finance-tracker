/** The Accounts page's read-only view: groups, totals, one-month change and "updated" wording. */
import { daysBetween, formatDate, type ISODate } from "./dates";
import { latestBalances, type Snapshot } from "./networth";

export interface ViewAccount {
  id: number;
  type: string;
  isLiability: boolean;
  balanceCents: number;
}

export const ACCOUNT_GROUPS: { key: string; label: string; types: string[] }[] = [
  { key: "cash", label: "Cash", types: ["checking", "savings", "hysa"] },
  { key: "cards", label: "Credit cards", types: ["credit_card"] },
  { key: "loans", label: "Loans", types: ["loan"] },
  { key: "invest", label: "Retirement & investments", types: ["401k", "roth_ira", "brokerage", "hsa"] },
  { key: "other", label: "Other assets", types: ["asset"] },
];

export interface AccountGroup<A extends ViewAccount> {
  key: string;
  label: string;
  accounts: A[];
  totalCents: number;
  isLiability: boolean;
  /** Share of everything owned (or owed), 0–1. null when there is nothing to take a share of. */
  share: number | null;
  /** Change since `since`. null unless every account in the group already had a balance then. */
  change: { cents: number; ratio: number | null } | null;
}

export function accountGroups<A extends ViewAccount>(accounts: A[], snapshots: Snapshot[], since: ISODate): AccountGroup<A>[] {
  const before = latestBalances(snapshots, since);
  const total = (list: A[]) => list.reduce((n, a) => n + a.balanceCents, 0);
  const owned = total(accounts.filter((a) => !a.isLiability));
  const owed = total(accounts.filter((a) => a.isLiability));
  return ACCOUNT_GROUPS.flatMap((g) => {
    const list = accounts.filter((a) => g.types.includes(a.type));
    if (list.length === 0) return [];
    const totalCents = total(list);
    const isLiability = list[0].isLiability;
    const whole = isLiability ? owed : owned;
    let change: AccountGroup<A>["change"] = null;
    if (list.every((a) => before.has(a.id))) {
      const then = list.reduce((n, a) => n + before.get(a.id)!.balanceCents, 0);
      change = { cents: totalCents - then, ratio: then > 0 ? (totalCents - then) / then : null };
    }
    return [{ key: g.key, label: g.label, accounts: list, totalCents, isLiability, share: whole > 0 ? totalCents / whole : null, change }];
  });
}

/**
 * How old a balance is. Bank-synced balances know the minute (`syncedAt`); typed ones only the day.
 */
export function updatedAgo(asOf: ISODate | null, syncedAt: string | null, today: ISODate, nowMs: number): string {
  if (syncedAt) {
    const minutes = Math.max(0, Math.floor((nowMs - Date.parse(syncedAt)) / 60_000));
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  if (!asOf) return "no balance yet";
  const days = daysBetween(asOf, today);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return days < 30 ? `${days} days ago` : formatDate(asOf);
}

const BRANDS: { match: RegExp; tile: string }[] = [
  { match: /chase/i, tile: "bg-[#0b4ea2]" },
  { match: /citi/i, tile: "bg-[#0369a1]" },
  { match: /\btd\b/i, tile: "bg-[#1a7f37]" },
  { match: /ally/i, tile: "bg-[#5b21b6]" },
  { match: /amex|american express/i, tile: "bg-[#0e7490]" },
  { match: /capital one/i, tile: "bg-[#1e293b]" },
  { match: /discover/i, tile: "bg-[#c2410c]" },
  { match: /bank of america|bofa/i, tile: "bg-[#b91c1c]" },
  { match: /wells/i, tile: "bg-[#991b1b]" },
  { match: /apple/i, tile: "bg-[#475569]" },
  { match: /fidelity/i, tile: "bg-[#047857]" },
  { match: /vanguard/i, tile: "bg-[#9f1239]" },
];

// Exact colors: the app's theme recolors some Tailwind names (its "blue" is green).
/** The color and short letters standing in for a bank's logo. */
export function brandMark(bank: string): { tile: string; initials: string } {
  const tile = BRANDS.find((b) => b.match.test(bank))?.tile ?? "bg-[#64748b]";
  const words = bank.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const first = words[0] ?? "?";
  // "TD", "US": already initials. "Ally Bank": A B reads worse than "Al".
  const initials = first.length <= 3 ? first : words.length > 1 ? first[0] + words[1][0] : first.slice(0, 2);
  return { tile, initials: initials.slice(0, 3) };
}
