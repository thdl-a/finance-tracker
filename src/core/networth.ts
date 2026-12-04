/** Net worth, balances from snapshots, credit utilization. */
import type { ISODate } from "./dates";

export interface Snapshot {
  accountId: number;
  asOf: ISODate;
  balanceCents: number;
  id?: number;
}

export interface AccountLike {
  id: number;
  isLiability: boolean;
}

/** Latest snapshot per account on or before `asOf` (defaults to all time). */
export function latestBalances(snapshots: Snapshot[], asOf?: ISODate): Map<number, Snapshot> {
  const latest = new Map<number, Snapshot>();
  for (const s of snapshots) {
    if (asOf && s.asOf > asOf) continue;
    const cur = latest.get(s.accountId);
    if (!cur || s.asOf > cur.asOf || (s.asOf === cur.asOf && (s.id ?? 0) > (cur.id ?? 0))) latest.set(s.accountId, s);
  }
  return latest;
}

export function netWorth(accounts: AccountLike[], snapshots: Snapshot[], asOf?: ISODate) {
  const latest = latestBalances(snapshots, asOf);
  let assets = 0;
  let liabilities = 0;
  for (const a of accounts) {
    const bal = latest.get(a.id)?.balanceCents ?? 0;
    if (a.isLiability) liabilities += bal;
    else assets += bal;
  }
  return { assetsCents: assets, liabilitiesCents: liabilities, netWorthCents: assets - liabilities };
}

/** Net worth at each of the given dates, carrying the latest known balance forward. */
export function netWorthSeries(accounts: AccountLike[], snapshots: Snapshot[], dates: ISODate[]) {
  return dates.map((d) => ({ date: d, ...netWorth(accounts, snapshots, d) }));
}

export interface CardBalance {
  id: number;
  balanceCents: number;
  creditLimitCents: number;
}

export function utilization(cards: CardBalance[]) {
  const perCard = cards.map((c) => ({
    id: c.id,
    utilization: c.creditLimitCents > 0 ? c.balanceCents / c.creditLimitCents : 0,
  }));
  const totalBal = cards.reduce((s, c) => s + Math.max(0, c.balanceCents), 0);
  const totalLimit = cards.reduce((s, c) => s + c.creditLimitCents, 0);
  return { perCard, overall: totalLimit > 0 ? totalBal / totalLimit : 0, totalBalanceCents: totalBal, totalLimitCents: totalLimit };
}
